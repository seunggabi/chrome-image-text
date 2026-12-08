import AppKit
let lines = ["이미지 안의 글자를 드래그해서 복사", "Live Text 2026 테스트 문장입니다", "가격: 12,900원 (부가세 포함)"]
let size = NSSize(width: 900, height: 320)
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 900, pixelsHigh: 320, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
NSColor.white.setFill(); NSRect(origin: .zero, size: size).fill()
for (i, l) in lines.enumerated() {
  (l as NSString).draw(at: NSPoint(x: 40, y: 230 - CGFloat(i) * 90), withAttributes: [.font: NSFont.systemFont(ofSize: 44), .foregroundColor: NSColor.black])
}
NSGraphicsContext.current = nil
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
