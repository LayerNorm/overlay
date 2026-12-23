import ExpoModulesCore
import PDFKit

public class OverlayPdfModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OverlayPdf")

    View(OverlayPdfView.self) {
      Events("onFail")
      Prop("uri") { (view: OverlayPdfView, uri: URL) in view.open(uri) }
      Prop("pageBackground") { (view: OverlayPdfView, color: UIColor) in view.pdf.backgroundColor = color }
    }
  }
}

/// Pages one under another, fitted to the width; pinch or double-tap to look closer.
class OverlayPdfView: ExpoView {
  let pdf = PDFView()
  let onFail = EventDispatcher()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    pdf.displayMode = .singlePageContinuous
    pdf.displayDirection = .vertical
    pdf.pageBreakMargins = UIEdgeInsets(top: 8, left: 12, bottom: 8, right: 12)
    addSubview(pdf)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    pdf.frame = bounds
  }

  func open(_ uri: URL) {
    guard let document = PDFDocument(url: uri) else {
      onFail()
      return
    }
    pdf.document = document
    pdf.autoScales = true
  }
}
