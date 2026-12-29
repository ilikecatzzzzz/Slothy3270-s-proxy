function shellTop() {
  try {
    return top.document.body?.dataset.shell === "true" ? top : null;
  } catch {
    return null;
  }
}
const cloakHost = shellTop() ?? window;

let inFrame;

try {
  inFrame = window !== top || window.shellRedirecting === true;
} catch (e) {
  inFrame = true;
}
if (store.get("ab") == null) store.set("ab", "true");
if (!inFrame && !navigator.userAgent.includes("Firefox") && store.get("ab") === "true") {
  const popup = open("about:blank", "_blank");
  if (popup && !popup.closed) {
    const doc = popup.document;
    const iframe = doc.createElement("iframe");
    const style = iframe.style;
    const link = doc.createElement("link");
    const script = doc.createElement("script");

    const name = store.get("name") || "My Drive - Google Drive";
    const icon = store.get("icon") || "https://ssl.gstatic.com/docs/doclist/images/drive_2022q3_32dp.png";

    doc.title = (window.laceTitle || (s => s))(name);
    link.rel = "icon";
    link.href = absoluteUrl(icon);

    iframe.src = cloakHost.location.href;
    style.position = "fixed";
    style.top = style.bottom = style.left = style.right = 0;
    style.border = style.outline = "none";
    style.width = style.height = "100%";

    script.textContent = `
      window.onbeforeunload = function (event) {
        const confirmationMessage = 'Leave Site?';
        (event || window.event).returnValue = confirmationMessage;
        return confirmationMessage;
      };
    `;

    doc.head.appendChild(link);
    doc.head.appendChild(script);
    doc.body.appendChild(iframe);

    cloakHost.location.replace(getRandomUrl());
  }
}

const splashUrl = "youtube.com/@sloth-cat-vr";
const SplashE = document.getElementById("splash");

function paintSplash() {
  const link = document.createElement("a");
  link.className = "splash-link";
  link.href = `https://${splashUrl}`;
  link.textContent = splashUrl;
  link.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    const input = document.getElementById("input");
    const form = document.getElementById("search-form");
    if (!input || !form) return;
    input.value = splashUrl;
    form.requestSubmit();
  });
  SplashE.replaceChildren(link);
}

paintSplash();

function getRandomUrl() {
  const randomUrls = [
    "https://kahoot.it",
    "https://classroom.google.com",
    "https://drive.google.com",
    "https://google.com",
    "https://docs.google.com",
    "https://slides.google.com",
    "https://www.nasa.gov",
    "https://blooket.com",
    "https://clever.com",
    "https://edpuzzle.com",
    "https://khanacademy.org",
    "https://wikipedia.org",
    "https://dictionary.com",
  ];
  return randomUrls[randRange(0, randomUrls.length)];
}

function randRange(min, max) {
  return Math.floor(Math.random() * (max - min) + min);
}

const SHORTCUTS_KEY = "homeShortcuts";
const DEFAULT_SHORTCUTS = ["https://google.com/", "https://youtube.com/", "https://classroom.google.com/", "https://drive.google.com/", "https://kahoot.it/", "https://blooket.com/", "https://wikipedia.org/", "https://khanacademy.org/"];
const LOCAL_SHORTCUT_ICONS = {
  "google.com": "/assets/media/favicon/google.png",
  "classroom.google.com": "/assets/media/favicon/classroom.png",
  "drive.google.com": "/assets/media/favicon/drive.png",
  "wikipedia.org": "/assets/media/favicon/wikipedia.png",
  "khanacademy.org": "/assets/media/favicon/khan.png",
};
const shortcutGrid = document.getElementById("shortcut-grid");
const shortcutDialog = document.getElementById("shortcut-dialog");
const shortcutForm = document.getElementById("shortcut-form");
const shortcutUrlInput = document.getElementById("shortcut-url");
const shortcutError = document.getElementById("shortcut-error");
const shortcuts = loadShortcuts();

function normalizeShortcutUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const rawUrl = value.trim();
  const candidate = /^[a-z][a-z\d+.-]*:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  try {
    const url = new URL(candidate);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function loadShortcuts() {
  const saved = store.get(SHORTCUTS_KEY);
  if (saved === null) return [...DEFAULT_SHORTCUTS];
  try {
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) throw new TypeError("Saved shortcuts must be an array.");
    const validShortcuts = parsed.map(normalizeShortcutUrl).filter(Boolean);
    if (validShortcuts.length !== parsed.length) console.warn("Some saved shortcuts were invalid and have been skipped.");
    return validShortcuts;
  } catch (error) {
    console.error("Could not load saved home shortcuts:", error);
    return [...DEFAULT_SHORTCUTS];
  }
}

function saveShortcuts() {
  store.set(SHORTCUTS_KEY, JSON.stringify(shortcuts));
}

function shortcutIconCandidates(url) {
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const localIcon = LOCAL_SHORTCUT_ICONS[host];
  if (localIcon) return [localIcon];
  return ["favicon.ico", "favicon.png", "apple-touch-icon.png"].map(path => new URL(path, parsed.origin).href);
}

function renderShortcuts() {
  shortcutGrid.replaceChildren();
  shortcuts.forEach((url, index) => {
    const parsedUrl = new URL(url);
    const name = parsedUrl.hostname.replace(/^www\./i, "");
    const item = document.createElement("div");
    item.className = "shortcut-item";

    const link = document.createElement("a");
    link.className = "shortcut-circle";
    link.href = url;
    link.title = name;
    link.setAttribute("aria-label", `Open ${name}`);
    link.addEventListener("click", event => {
      event.preventDefault();
      const input = document.getElementById("input");
      const form = document.getElementById("search-form");
      if (!input || !form) return;
      input.value = url;
      form.requestSubmit();
    });

    const logo = document.createElement("span");
    logo.className = "shortcut-logo";
    const image = document.createElement("img");
    image.alt = "";
    const fallback = document.createElement("span");
    fallback.className = "shortcut-fallback";
    fallback.textContent = name.charAt(0).toUpperCase();
    fallback.hidden = true;
    const iconCandidates = shortcutIconCandidates(url);
    let iconIndex = 0;
    image.addEventListener("error", () => {
      iconIndex += 1;
      if (iconIndex < iconCandidates.length) {
        image.src = iconCandidates[iconIndex];
      } else {
        image.hidden = true;
        fallback.hidden = false;
      }
    });
    image.src = iconCandidates[0];
    logo.append(image, fallback);
    link.appendChild(logo);

    const removeButton = document.createElement("button");
    removeButton.className = "shortcut-delete";
    removeButton.type = "button";
    removeButton.textContent = "×";
    removeButton.title = `Remove ${name}`;
    removeButton.setAttribute("aria-label", `Remove ${name} shortcut`);
    removeButton.addEventListener("click", () => {
      shortcuts.splice(index, 1);
      saveShortcuts();
      renderShortcuts();
    });

    item.append(link, removeButton);
    shortcutGrid.appendChild(item);
  });

  const addItem = document.createElement("div");
  addItem.className = "shortcut-item";
  const addButton = document.createElement("button");
  addButton.className = "shortcut-circle shortcut-add";
  addButton.type = "button";
  addButton.textContent = "+";
  addButton.title = "Add a shortcut";
  addButton.setAttribute("aria-label", "Add a shortcut");
  addButton.addEventListener("click", () => {
    shortcutError.hidden = true;
    shortcutUrlInput.value = "";
    shortcutDialog.showModal();
    shortcutUrlInput.focus();
  });
  addItem.appendChild(addButton);
  shortcutGrid.appendChild(addItem);
}

shortcutForm.addEventListener("submit", event => {
  event.preventDefault();
  const url = normalizeShortcutUrl(shortcutUrlInput.value);
  if (!url) {
    shortcutError.textContent = "Enter a valid website URL using http or https.";
    shortcutError.hidden = false;
    shortcutUrlInput.focus();
    return;
  }
  if (shortcuts.includes(url)) {
    shortcutError.textContent = "That shortcut is already on the home page.";
    shortcutError.hidden = false;
    shortcutUrlInput.focus();
    return;
  }
  shortcuts.push(url);
  saveShortcuts();
  renderShortcuts();
  shortcutDialog.close();
});

document.getElementById("shortcut-cancel").addEventListener("click", () => shortcutDialog.close());
shortcutDialog.addEventListener("click", event => {
  if (event.target === shortcutDialog) shortcutDialog.close();
});

renderShortcuts();

document.getElementById("new-tab-button").addEventListener("click", () => {
  if (window.frameElement?.parentElement?.id === "frame-container") {
    window.open();
    return;
  }
  window.location.href = "/tabs";
});

(function buildHeading() {
  const heading = document.querySelector("h1.title");
  if (!heading) return;
  heading.textContent = "Slothy3270's proxy";
  const versionLabel = document.getElementById("home-version");
  if (versionLabel) {
    fetch("/settings", { cache: "no-store" })
      .then(response => response.ok ? response.text() : Promise.reject())
      .then(html => {
        const match = html.match(/<span id="settings-version"[^>]*>\s*(Version[^<]*)<\/span>/i);
        if (match) versionLabel.textContent = match[1].trim();
      })
      .catch(() => {});
  }
})();
