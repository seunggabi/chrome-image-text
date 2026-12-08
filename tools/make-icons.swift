// 확장 아이콘(16/48/128 PNG)을 그립니다: 사진 틀 안의 글자 줄과 선택 하이라이트.
// 실행: swift tools/make-icons.swift extension/icons
import AppKit

let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "extension/icons"

func draw(_ size: Int) -> Data {
    let s = CGFloat(size)
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
                               samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                               bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let u = s / 16 // 16px 격자 기준 단위

    // 배경: 둥근 사각형(사진)
    let bg = NSBezierPath(roundedRect: NSRect(x: 0.5 * u, y: 0.5 * u, width: 15 * u, height: 15 * u), xRadius: 3.2 * u, yRadius: 3.2 * u)
    NSColor(calibratedRed: 0.13, green: 0.40, blue: 0.95, alpha: 1).setFill()
    bg.fill()

    // 글자 줄 세 개(흰색), 가운데 줄 일부에 선택 하이라이트(노랑)
    let white = NSColor.white
    let lines: [(CGFloat, CGFloat)] = [(10.6, 10.5), (7.2, 9.0), (3.8, 6.5)]
    for (i, (y, w)) in lines.enumerated() {
        let rect = NSRect(x: 3 * u, y: y * u, width: w * u, height: 1.7 * u)
        if i == 1 {
            NSColor(calibratedRed: 1.0, green: 0.82, blue: 0.2, alpha: 1).setFill()
            NSBezierPath(roundedRect: rect.insetBy(dx: -0.7 * u, dy: -0.7 * u), xRadius: 0.6 * u, yRadius: 0.6 * u).fill()
        }
        white.setFill()
        NSBezierPath(roundedRect: rect, xRadius: 0.85 * u, yRadius: 0.85 * u).fill()
    }
    NSGraphicsContext.current = nil
    return rep.representation(using: .png, properties: [:])!
}

for size in [16, 32, 48, 128] {
    let url = URL(fileURLWithPath: outDir).appendingPathComponent("icon\(size).png")
    try! draw(size).write(to: url)
    print(url.path)
}
