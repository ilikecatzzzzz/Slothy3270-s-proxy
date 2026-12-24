use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

use flume::{Receiver, Sender};
use futures_util::FutureExt;
use send_wrapper::SendWrapper;
use wisp_mux::{
    ws::{
        async_iterator_transport_read, async_iterator_transport_write, Payload, TransportRead,
        TransportWrite,
    },
    WispError,
};
use worker::{
    js_sys::{ArrayBuffer, Uint8Array},
    wasm_bindgen::{closure::Closure, JsCast},
    worker_sys::web_sys::{BinaryType, MessageEvent, WebSocket},
};

const MAX_QUEUED_MESSAGES: usize = 64;

pub struct WebSocketTransport {
    socket: Arc<SendWrapper<WebSocket>>,
    closed: Arc<AtomicBool>,
    close_sender: Sender<()>,
    _on_close: SendWrapper<Closure<dyn Fn()>>,
    _on_message: SendWrapper<Closure<dyn Fn(MessageEvent)>>,
}

struct WebSocketReader {
    messages: Receiver<Vec<u8>>,
    closed: Arc<AtomicBool>,
    close_receiver: Receiver<()>,
}

impl WebSocketTransport {
    pub fn connect(socket: WebSocket) -> (impl TransportWrite, impl TransportRead) {
        let (message_sender, messages) = flume::bounded(MAX_QUEUED_MESSAGES);
        let (close_sender, close_receiver) = flume::bounded(1);
        let closed = Arc::new(AtomicBool::new(false));

        let on_message_sender = message_sender.clone();
        let on_message_close = close_sender.clone();
        let on_message_closed = closed.clone();
        let on_message_socket = socket.clone();
        let on_message = Closure::wrap(Box::new(move |event: MessageEvent| {
            let Ok(buffer) = event.data().dyn_into::<ArrayBuffer>() else {
                on_message_closed.store(true, Ordering::Release);
                let _ = on_message_close.try_send(());
                let _ = on_message_socket.close();
                return;
            };

            let message = Uint8Array::new(&buffer).to_vec();
            if on_message_sender.try_send(message).is_err() {
                on_message_closed.store(true, Ordering::Release);
                let _ = on_message_close.try_send(());
                let _ = on_message_socket.close();
            }
        }) as Box<dyn Fn(MessageEvent)>);

        let on_close_sender = close_sender.clone();
        let on_close_closed = closed.clone();
        let on_close = Closure::wrap(Box::new(move || {
            on_close_closed.store(true, Ordering::Release);
            let _ = on_close_sender.try_send(());
        }) as Box<dyn Fn()>);

        socket.set_binary_type(BinaryType::Arraybuffer);
        socket.set_onmessage(Some(on_message.as_ref().unchecked_ref()));
        socket.set_onclose(Some(on_close.as_ref().unchecked_ref()));

        let reader = WebSocketReader {
            messages,
            closed: closed.clone(),
            close_receiver,
        };
        let writer = Self {
            socket: Arc::new(SendWrapper::new(socket)),
            closed,
            close_sender,
            _on_close: SendWrapper::new(on_close),
            _on_message: SendWrapper::new(on_message),
        };

        (writer.into_write(), reader.into_read())
    }

    fn into_write(self) -> impl TransportWrite {
        let close_state = (
            self.socket.clone(),
            self.closed.clone(),
            self.close_sender.clone(),
        );
        async_iterator_transport_write(
            self,
            |this, payload| {
                Box::pin(async move {
                    if this.closed.load(Ordering::Acquire) {
                        return Err(WispError::WsImplSocketClosed);
                    }
                    this.socket
                        .send_with_js_u8_array(&Uint8Array::from(&payload[..]))
                        .map_err(|_| WispError::WsImplSocketClosed)?;
                    Ok(this)
                })
            },
            close_state,
            |(socket, closed, close_sender)| {
                Box::pin(async move {
                    socket.set_onopen(None);
                    socket.set_onclose(None);
                    socket.set_onerror(None);
                    socket.set_onmessage(None);
                    closed.store(true, Ordering::Release);
                    let _ = close_sender.try_send(());
                    socket.close().map_err(|_| WispError::WsImplSocketClosed)
                })
            },
        )
    }
}

impl WebSocketReader {
    fn into_read(self) -> impl TransportRead {
        async_iterator_transport_read(self, |reader| {
            Box::pin(async move {
                if reader.closed.load(Ordering::Acquire) {
                    return Ok(None);
                }

                let messages = reader.messages.clone();
                let close_receiver = reader.close_receiver.clone();
                let next = futures_util::select! {
                  message = messages.recv_async().fuse() => message.ok().map(Payload::from),
                  _ = close_receiver.recv_async().fuse() => None,
                };

                Ok(next.map(|payload| (payload, reader)))
            })
        })
    }
}
