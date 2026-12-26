interface TokenClient { initTokenClient(o: { client_id: string; scope: string; hd: string; prompt?: string; callback: (r: { access_token?: string; error?: string }) => void; error_callback: (e: { type: string }) => void }): { requestAccessToken(): void } }
declare global { interface Window { google?: { accounts: { oauth2: TokenClient } } } }

let script: Promise<void> | null = null;
/** Loads Google's script once. A failed load is forgotten, so pressing the button tries again. */
export const loadGoogle = () => script ??= new Promise<void>((done, fail) => { const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = () => done(); s.onerror = () => { script = null; s.remove(); fail(); }; document.head.append(s); });

/** iPads say they're Macs, but Macs have no touch screen. */
export const onIos = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** The browser didn't let Google's window open. */
export class Blocked extends Error {}

/**
 * Opens Google's window and returns a token, or null if they closed it.
 * Safari only opens a window right at a tap, so load the script first: with it loaded, nothing here waits before the window opens.
 * `drive.file` lets the portal add a file and open only the files it added. It can't see anything else in someone's Drive.
 */
export async function askGoogle(clientId: string, scope: string, prompt?: string): Promise<string | null> {
  if (!window.google) try { await loadGoogle(); } catch { throw new Error("Google didn't load. Check your connection, or turn off a blocker for this page."); }
  return new Promise((done, fail) => window.google!.accounts.oauth2.initTokenClient({
    client_id: clientId, scope, hd: "cornell.edu", prompt,
    callback: (r) => r.access_token ? done(r.access_token) : r.error === "access_denied" ? done(null) : fail(new Error("Google didn't finish. Please try again.")),
    error_callback: (e) => e.type === "popup_closed" ? done(null) : fail(e.type !== "popup_failed_to_open" ? new Error("Google didn't finish. Please try again.")
      : new Blocked(onIos() ? "Google's window didn't open. Open this page in Safari, then try again." : "Your browser blocked Google's window. Allow pop-ups for this page, then try again.")),
  }).requestAccessToken());
}

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
/** Adds a .pptx to the person's own Drive as a Google Slides file, and returns its address. The token is used here and never kept or sent to the portal. */
export async function toGoogleSlides(token: string, file: Blob, name: string): Promise<string> {
  const no = async (r: Response) => {
    const why = JSON.stringify(await r.json().catch(() => ({})));
    return new Error(/accessNotConfigured|SERVICE_DISABLED/.test(why) ? "Google Slides isn't set up for the portal yet. A portal admin has to turn on the Google Drive API first. Until then, download the PowerPoint file."
      : /storageQuota/.test(why) ? "Your Google Drive is full. Free up some space, or download the PowerPoint file." : /insufficient|scope/i.test(why) ? "Google needs your permission to add the file. Press the button again and tick the box about Google Drive."
      : "Google couldn't make the slides. Try again, or download the PowerPoint file.");
  };
  const start = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,webViewLink", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-upload-content-type": PPTX }, body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.presentation" }) });
  const to = start.headers.get("location"); if (!start.ok || !to) throw await no(start);
  const sent = await fetch(to, { method: "PUT", headers: { "content-type": PPTX }, body: file }); if (!sent.ok) throw await no(sent);
  const made = await sent.json() as { id: string; webViewLink?: string };
  return made.webViewLink ?? `https://docs.google.com/presentation/d/${made.id}/edit`;
}
