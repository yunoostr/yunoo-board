/**
 * The page that holds the drawing. It has no address and no network, and runs one script, its own: a
 * text or an image of a design can neither run anything nor call anywhere.
 */
export function designDocument(
  nonce: string,
  view: { readonly script: string; readonly fonts: string },
) {
  const policy = [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    // The files that the app hands over.
    "img-src blob:",
    "font-src data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  const script = view.script.replace(/<\/script/gi, "<\\/script");
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><style nonce="${nonce}">${view.fonts}</style></head><body><div id="design"></div><script nonce="${nonce}">(function(){
function post(message){window.ReactNativeWebView.postMessage(message);}
function failed(isOver,cause){post(JSON.stringify({type:"failed",isOver:isOver,reason:String(cause)}));}
window.addEventListener("error",function(event){failed(false,event.error||event.message);});
window.addEventListener("unhandledrejection",function(event){failed(false,event.reason);});
try{${script}
window.YunooDesignView=YunooDesign.start(document.getElementById("design"),post,"${nonce}");}catch(cause){failed(true,cause);}
})();</script></body></html>`;
}
