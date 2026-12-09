// Prints a Character Dossier sheet to PDF through WebKit, the engine Safari uses, to check Safari's
// print layout (page breaks especially) without clicking through Safari. macOS only.
// Usage: npm run dev   (in another terminal; serves dist/ on http://localhost:8080/)
//        swiftc -O tools/print-webkit.swift -o /tmp/print-webkit
//        /tmp/print-webkit http://localhost:8080/ <character.json> <out.pdf> <all|public|menu> [label]
// "all" and "public" match the print dialog's choices; "menu" is printing from the browser menu.
import Cocoa
import WebKit

let args = CommandLine.arguments
let url = URL(string: args[1])!
let charJSON = try! String(contentsOfFile: args[2], encoding: .utf8)
let outURL = URL(fileURLWithPath: args[3])
let mode = args[4]
let label = args.count > 5 ? args[5] : ""

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)

final class Driver: NSObject, WKNavigationDelegate {
  let web: WKWebView
  let window: NSWindow
  var stage = 0
  init(frame: NSRect) {
    let cfg = WKWebViewConfiguration()
    cfg.websiteDataStore = .nonPersistent()
    web = WKWebView(frame: frame, configuration: cfg)
    window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
    super.init()
    window.contentView = web
    web.navigationDelegate = self
  }
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    stage += 1
    if stage == 1 {
      // Seed the character into this browser's storage, then reload so the app opens it.
      let seed = """
      (() => { const c = \(charJSON); localStorage.setItem("character-dossier:v1",
        JSON.stringify({ characters: { otto: { character: c, updated: Date.now() } }, current: "otto", prefs: {} })); })();
      """
      web.evaluateJavaScript(seed) { _, err in
        if let err { print("seed error:", err); exit(1) }
        self.web.reload()
      }
      return
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) { self.prepare() }
  }
  func prepare() {
    let js = """
    (() => {
      const r = document.documentElement;
      if ("\(mode)" !== "menu") r.dataset.print = "\(mode)";
      const s = document.querySelector("#print-stamp"); s.textContent = \(String(reflecting: label)); s.hidden = !s.textContent;
      window.dispatchEvent(new Event("beforeprint"));
      return document.querySelectorAll(".print-text").length + " copies; name=" + (document.querySelector("#f-name")||{}).value;
    })();
    """
    web.evaluateJavaScript(js) { res, err in
      print("prepared:", res ?? "nil", err ?? "")
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.printPDF() }
    }
  }
  func printPDF() {
    let info = NSPrintInfo.shared.copy() as! NSPrintInfo
    info.paperSize = NSSize(width: 612, height: 792)
    info.topMargin = 28; info.bottomMargin = 28; info.leftMargin = 28; info.rightMargin = 28
    info.horizontalPagination = .fit
    info.verticalPagination = .automatic
    info.jobDisposition = .save
    info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = outURL
    let op = web.printOperation(with: info)
    op.showsPrintPanel = false
    op.showsProgressPanel = false
    op.view?.frame = web.bounds
    op.runModal(for: window, delegate: self, didRun: #selector(done(_:success:contextInfo:)), contextInfo: nil)
  }
  @objc func done(_ op: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
    print("printed:", success, outURL.path)
    exit(success ? 0 : 1)
  }
}

let driver = Driver(frame: NSRect(x: 0, y: 0, width: 1000, height: 900))
driver.web.load(URLRequest(url: url))
DispatchQueue.main.asyncAfter(deadline: .now() + 40) { print("timeout"); exit(2) }
app.run()
