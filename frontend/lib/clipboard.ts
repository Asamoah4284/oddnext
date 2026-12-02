/**
 * Copy text to the clipboard.
 *
 * `navigator.clipboard` only exists in secure contexts (https:// or localhost).
 * When the site is opened over plain http (e.g. a LAN IP like 192.168.x.x) it is
 * undefined, so fall back to the old hidden-textarea + execCommand("copy") trick.
 * Never throws; resolves to whether the copy worked.
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof window === "undefined") return false;

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy method
  }

  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.top = "-1000px";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    el.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}
