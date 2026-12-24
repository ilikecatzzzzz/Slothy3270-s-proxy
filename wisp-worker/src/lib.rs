mod websocket;

use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};

use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio_util::compat::FuturesAsyncReadCompatExt;
use url::Url;
use wisp_mux::{
    packet::{CloseReason, StreamType},
    stream::MuxStream,
    ServerMux, WispError,
};
use worker::{
    event, wasm_bindgen_futures::spawn_local, worker_sys::web_sys::WebSocket, Context, Env, Error,
    Method, Request, Response, Result, Socket, WebSocketPair,
};

const WISP_PATH: &str = "/wisp/";
const MAX_ACTIVE_STREAMS_PER_CONNECTION: usize = 8;
const MAX_TOKEN_BYTES: usize = 512;
const MIN_TOKEN_BYTES: usize = 32;

fn token_matches(url: &Url, expected: &str) -> bool {
    if !(MIN_TOKEN_BYTES..=MAX_TOKEN_BYTES).contains(&expected.len()) {
        return false;
    }

    let mut supplied = None;
    for (key, value) in url.query_pairs() {
        if key != "token" || supplied.is_some() {
            return false;
        }
        supplied = Some(value.into_owned());
    }

    let Some(supplied) = supplied else {
        return false;
    };
    if !(MIN_TOKEN_BYTES..=MAX_TOKEN_BYTES).contains(&supplied.len()) {
        return false;
    }

    let expected_hash = Sha256::digest(expected.as_bytes());
    let supplied_hash = Sha256::digest(supplied.as_bytes());
    bool::from(expected_hash.as_slice().ct_eq(supplied_hash.as_slice()))
}

fn allowed_destination(host: &str, port: u16) -> bool {
    if !matches!(port, 80 | 443) || !host.is_ascii() {
        return false;
    }

    let host = host.strip_suffix('.').unwrap_or(host);
    if host.is_empty() || host.ends_with('.') || host.contains("..") {
        return false;
    }

    const EXACT_HOSTS: &[&str] = &[
        "google.com",
        "www.google.com",
        "www.youtube.com",
        "m.youtube.com",
        "youtubei.googleapis.com",
        "s.ytimg.com",
        "i.ytimg.com",
        "googlevideo.com",
    ];

    EXACT_HOSTS
        .iter()
        .any(|allowed| host.eq_ignore_ascii_case(allowed))
        || host.to_ascii_lowercase().ends_with(".googlevideo.com")
}

fn to_worker_error(error: WispError) -> Error {
    Error::RustError(error.to_string())
}

async fn handle_tcp(
    packet: wisp_mux::packet::ConnectPacket,
    stream: MuxStream<impl wisp_mux::ws::TransportWrite>,
) -> Result<()> {
    let mut socket = Socket::builder().connect(packet.host, packet.port)?;
    let mut wisp_stream = stream.into_async_rw().compat();
    tokio::io::copy_bidirectional(&mut socket, &mut wisp_stream).await?;
    Ok(())
}

async fn handle_websocket(ws: WebSocket) -> Result<()> {
    let (writer, reader) = websocket::WebSocketTransport::connect(ws);
    let (server, mux_future) = ServerMux::new(reader, writer, 128, None)
        .await
        .map_err(to_worker_error)?
        .with_no_required_extensions();

    spawn_local(async move {
        if let Err(error) = mux_future.await {
            worker::console_warn!("Wisp mux stopped: {:?}", error);
        }
    });

    let active_streams = Arc::new(AtomicUsize::new(0));
    while let Some((packet, stream)) = server.wait_for_stream().await {
        if !matches!(packet.stream_type, StreamType::Tcp) {
            stream
                .close(CloseReason::ServerStreamInvalidInfo)
                .await
                .map_err(to_worker_error)?;
            continue;
        }

        if !allowed_destination(&packet.host, packet.port) {
            stream
                .close(CloseReason::ServerStreamBlockedAddress)
                .await
                .map_err(to_worker_error)?;
            continue;
        }

        if active_streams
            .try_update(Ordering::AcqRel, Ordering::Acquire, |count| {
                (count < MAX_ACTIVE_STREAMS_PER_CONNECTION).then_some(count + 1)
            })
            .is_err()
        {
            stream
                .close(CloseReason::ServerStreamThrottled)
                .await
                .map_err(to_worker_error)?;
            continue;
        }

        let active_streams = active_streams.clone();
        spawn_local(async move {
            if handle_tcp(packet, stream).await.is_err() {
                worker::console_warn!("Wisp TCP stream ended with an error");
            }
            active_streams.fetch_sub(1, Ordering::AcqRel);
        });
    }

    Ok(())
}

#[event(fetch)]
async fn main(request: Request, env: Env, _ctx: Context) -> Result<Response> {
    if request.method() != Method::Get || request.path() != WISP_PATH {
        return Response::error("Not found", 404);
    }

    let upgrade = request.headers().get("Upgrade")?;
    if !upgrade
        .as_deref()
        .is_some_and(|value| value.eq_ignore_ascii_case("websocket"))
    {
        return Response::error("WebSocket upgrade required", 426);
    }

    let token = match env.secret("WISP_AUTH_TOKEN") {
        Ok(token) => token.to_string(),
        Err(_) => return Response::error("Wisp authentication is not configured", 503),
    };
    if !token_matches(&request.url()?, &token) {
        return Response::error("Unauthorized", 401);
    }

    let pair = WebSocketPair::new()?;
    pair.server.accept()?;
    let server = pair.server;
    spawn_local(async move {
        if let Err(error) = handle_websocket(server.as_ref().clone()).await {
            worker::console_warn!("Wisp WebSocket ended: {:?}", error);
        }
    });

    Response::from_websocket(pair.client)
}

#[cfg(test)]
mod tests {
    use super::{allowed_destination, token_matches};
    use url::Url;

    #[test]
    fn allows_only_approved_hosts_and_web_ports() {
        assert!(allowed_destination("www.youtube.com", 443));
        assert!(allowed_destination("google.com", 443));
        assert!(allowed_destination("r1---sn.googlevideo.com", 443));
        assert!(allowed_destination("googlevideo.com.", 80));
        assert!(!allowed_destination("googlevideo.com.attacker.test", 443));
        assert!(!allowed_destination("127.0.0.1", 443));
        assert!(!allowed_destination("www.youtube.com", 22));
    }

    #[test]
    fn requires_one_matching_token_parameter() {
        let token = "a".repeat(32);
        let url = Url::parse(&format!("https://example.test/wisp/?token={token}")).unwrap();
        assert!(token_matches(&url, &token));

        let duplicate = Url::parse(&format!(
            "https://example.test/wisp/?token={token}&token={token}"
        ))
        .unwrap();
        assert!(!token_matches(&duplicate, &token));
        assert!(!token_matches(&url, &"b".repeat(32)));
    }
}
