// Image Text 확장의 macOS native messaging host.
// Chrome과 stdin/stdout으로 통신합니다(4바이트 길이 + UTF-8 JSON). 규약은 PROTOCOL.md 참고.
// Vision 모델을 처음 불러오는 데 시간이 오래 걸리므로, 이 프로세스는 stdin이 닫힐 때까지 살아 있으면서
// 여러 요청을 차례로 처리합니다. stdout에는 프레임된 메시지만 씁니다(로그는 stderr).
//
// 디버깅용: `image-text-host --ocr <이미지 파일>` 을 실행하면 결과 JSON을 한 줄로 출력합니다.

import Foundation
import ImageIO
import Vision

let hostVersion = "1.0.0"

struct HostError: Error { let message: String }

// MARK: - 출력

let outputLock = NSLock()

func send(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object) else {
        FileHandle.standardError.write("응답을 JSON으로 만들지 못했습니다\n".data(using: .utf8)!)
        return
    }
    var length = UInt32(data.count).littleEndian
    var frame = Data(bytes: &length, count: 4)
    frame.append(data)
    outputLock.lock()
    FileHandle.standardOutput.write(frame)
    outputLock.unlock()
}

// MARK: - OCR

/// Vision 좌표(왼쪽 아래 원점)를 왼쪽 위 원점의 0~1 좌표로 바꿉니다.
func topLeftBox(_ r: CGRect) -> [String: Double] {
    return [
        "x": Double(r.minX),
        "y": Double(1 - r.maxY),
        "w": Double(r.width),
        "h": Double(r.height),
    ]
}

/// 공백이 아닌 글자 덩어리(단어)의 범위를 순서대로 돌려줍니다.
func wordRanges(in text: String) -> [Range<String.Index>] {
    var ranges: [Range<String.Index>] = []
    var start: String.Index? = nil
    var i = text.startIndex
    while i < text.endIndex {
        if text[i].isWhitespace {
            if let s = start { ranges.append(s..<i); start = nil }
        } else if start == nil {
            start = i
        }
        i = text.index(after: i)
    }
    if let s = start { ranges.append(s..<text.endIndex) }
    return ranges
}

func makeRequest() -> VNRecognizeTextRequest {
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.recognitionLanguages = ["ko-KR", "en-US"]
    req.usesLanguageCorrection = true
    return req
}

/// 한 변의 최대 픽셀 수. 확장은 4096px 이하로 줄여 보내며, 그보다 큰 입력은 거부합니다.
let maxPixelEdge = 8192

func recognize(imageData: Data, pngOnly: Bool = true) throws -> [String: Any] {
    guard let source = CGImageSourceCreateWithData(imageData as CFData, nil) else {
        throw HostError(message: "이미지를 디코딩하지 못했습니다")
    }
    // 확장은 브라우저가 디코드한 픽셀을 PNG로 다시 인코딩해서 보냅니다. 공격 표면을 줄이기 위해 PNG만 받습니다.
    if pngOnly && (CGImageSourceGetType(source) as String?) != "public.png" {
        throw HostError(message: "PNG 이미지만 받습니다")
    }
    // 디코드하기 전에 크기를 확인합니다(압축 폭탄 방지).
    guard let header = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let pw = header[kCGImagePropertyPixelWidth] as? Int, let ph = header[kCGImagePropertyPixelHeight] as? Int,
          pw > 0, ph > 0 else {
        throw HostError(message: "이미지 크기를 읽지 못했습니다")
    }
    if pw > maxPixelEdge || ph > maxPixelEdge {
        throw HostError(message: "이미지가 너무 큽니다(한 변 최대 \(maxPixelEdge)px)")
    }
    guard let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
        throw HostError(message: "이미지를 디코딩하지 못했습니다")
    }
    // 브라우저는 EXIF 방향을 적용해 그리므로 Vision에도 같은 방향을 알려 줍니다.
    var orientation = CGImagePropertyOrientation.up
    var width = image.width
    var height = image.height
    if let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
       let raw = props[kCGImagePropertyOrientation] as? UInt32,
       let o = CGImagePropertyOrientation(rawValue: raw) {
        orientation = o
        if [.left, .right, .leftMirrored, .rightMirrored].contains(o) {
            swap(&width, &height)
        }
    }

    let req = makeRequest()
    try VNImageRequestHandler(cgImage: image, orientation: orientation, options: [:]).perform([req])

    var lines: [[String: Any]] = []
    for observation in req.results ?? [] {
        guard let candidate = observation.topCandidates(1).first else { continue }
        let text = candidate.string
        let ranges = wordRanges(in: text)
        if ranges.isEmpty { continue }

        var line: [String: Any] = topLeftBox(observation.boundingBox)
        line["text"] = ranges.map { String(text[$0]) }.joined(separator: " ")

        var words: [[String: Any]] = []
        for r in ranges {
            guard let box = try? candidate.boundingBox(for: r)?.boundingBox else { words = []; break }
            var word: [String: Any] = topLeftBox(box)
            word["text"] = String(text[r])
            words.append(word)
        }
        if words.count == ranges.count { line["words"] = words }
        lines.append(line)
    }
    return ["width": width, "height": height, "lines": lines]
}

/// 첫 인식 때 모델을 불러오느라 오래 걸리므로, 시작하자마자 작은 빈 이미지로 한 번 돌려 둡니다.
func prewarm() {
    let space = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(data: nil, width: 64, height: 32, bitsPerComponent: 8, bytesPerRow: 0,
                              space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: 64, height: 32))
    guard let image = ctx.makeImage() else { return }
    try? VNImageRequestHandler(cgImage: image, options: [:]).perform([makeRequest()])
}

/// Chrome은 host → Chrome 메시지를 1 MB까지만 받습니다. 넘을 것 같으면 단어별 상자를 빼고, 그래도 크면 오류로 돌려줍니다.
let maxOutgoing = 1_000_000

func encodedSize(_ object: [String: Any]) -> Int {
    return (try? JSONSerialization.data(withJSONObject: object).count) ?? Int.max
}

func fitToLimit(_ result: [String: Any], id: Any) -> [String: Any] {
    if encodedSize(result) <= maxOutgoing { return result }
    var slim = result
    if let lines = result["lines"] as? [[String: Any]] {
        slim["lines"] = lines.map { line -> [String: Any] in
            var l = line
            l.removeValue(forKey: "words")
            return l
        }
    }
    if encodedSize(slim) <= maxOutgoing { return slim }
    return ["id": id, "error": "인식 결과가 너무 큽니다"]
}

// MARK: - 입력

func readExactly(_ count: Int) -> Data? {
    var buffer = Data()
    while buffer.count < count {
        let chunk = FileHandle.standardInput.readData(ofLength: count - buffer.count)
        if chunk.isEmpty { return nil }
        buffer.append(chunk)
    }
    return buffer
}

let maxIncoming = 64 * 1024 * 1024 + 1024
let workQueue = DispatchQueue(label: "image-text-host.ocr")

func handle(_ payload: Data) {
    guard let object = try? JSONSerialization.jsonObject(with: payload) as? [String: Any] else {
        send(["id": NSNull(), "error": "요청 JSON을 읽지 못했습니다"])
        return
    }
    let id = object["id"] ?? NSNull()
    if object["ping"] as? Bool == true {
        send(["id": id, "pong": true, "version": hostVersion, "platform": "mac", "ocrLanguage": makeRequest().recognitionLanguages.joined(separator: ",")])
        return
    }
    guard let base64 = object["image"] as? String,
          let imageData = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else {
        send(["id": id, "error": "image(base64) 필드가 없거나 잘못되었습니다"])
        return
    }
    workQueue.async {
        do {
            var result = try autoreleasepool { try recognize(imageData: imageData) }
            result["id"] = id
            send(fitToLimit(result, id: id))
        } catch let e as HostError {
            send(["id": id, "error": e.message])
        } catch {
            send(["id": id, "error": "글자 인식 실패: \(error.localizedDescription)"])
        }
    }
}

// MARK: - 진입점

let args = CommandLine.arguments
if args.count >= 3 && args[1] == "--ocr" {
    do {
        let data = try Data(contentsOf: URL(fileURLWithPath: args[2]))
        let result = try recognize(imageData: data, pngOnly: false)
        let json = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
        print(String(data: json, encoding: .utf8)!)
        exit(0)
    } catch {
        FileHandle.standardError.write("\(error)\n".data(using: .utf8)!)
        exit(1)
    }
}

workQueue.async { prewarm() }

while let header = readExactly(4) {
    let length = Int(header.withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) }.littleEndian)
    if length > maxIncoming {
        send(["id": NSNull(), "error": "요청이 너무 큽니다"])
        break
    }
    guard let payload = readExactly(length) else { break }
    handle(payload)
}
// stdin이 닫히면 진행 중인 작업이 끝난 뒤 종료합니다.
workQueue.sync {}
exit(0)
