// Renders the app icons in src/icons/ from the Icon Composer documents in design/icon/.
// Run on a Mac with Icon Composer installed (its ictool does the Liquid Glass rendering):
//   swift tools/render-icons.swift
// The PNGs are committed, so building the site doesn't need a Mac.
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
let ictool = "/Applications/Icon Composer.app/Contents/Executables/ictool"
let out = root.appendingPathComponent("src/icons")
let charcoal = CGColor(srgbRed: 0x2b / 255.0, green: 0x2e / 255.0, blue: 0x33 / 255.0, alpha: 1)

/// Render an Icon Composer document at 1024 px with ictool.
func render(_ document: String) throws -> CGImage {
    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).png")
    let p = Process()
    p.executableURL = URL(fileURLWithPath: ictool)
    p.arguments = [root.appendingPathComponent(document).path, "--export-image", "--output-file", tmp.path,
                   "--platform", "iOS", "--rendition", "Default", "--width", "1024", "--height", "1024", "--scale", "1"]
    p.standardOutput = FileHandle.nullDevice
    try p.run()
    p.waitUntilExit()
    // Read the file into memory first: images decode lazily, and the file is deleted below.
    guard p.terminationStatus == 0, let data = try? Data(contentsOf: tmp),
          let src = CGImageSourceCreateWithData(data as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(src, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary) else {
        throw NSError(domain: "render-icons", code: 1, userInfo: [NSLocalizedDescriptionKey: "ictool couldn't render \(document)"])
    }
    try? FileManager.default.removeItem(at: tmp)
    return image
}

/// Write `image` at `size` px. `flatten` paints the background color under it, for the iOS Home
/// Screen, which applies its own rounded mask and would turn transparent corners black.
func write(_ image: CGImage, _ name: String, size: Int, flatten: Bool = false) throws {
    let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.interpolationQuality = .high
    let rect = CGRect(x: 0, y: 0, width: size, height: size)
    if flatten {
        ctx.setFillColor(charcoal)
        ctx.fill(rect)
    }
    ctx.draw(image, in: rect)
    let url = out.appendingPathComponent(name)
    guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else { return }
    CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
    CGImageDestinationFinalize(dest)
    print("wrote src/icons/\(name)")
}

try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
let icon = try render("design/icon/dossier.icon")
let favicon = try render("design/icon/favicon.icon") // the die alone: the sheet is noise at tab size
try write(favicon, "favicon-32.png", size: 32)
try write(icon, "apple-touch-icon.png", size: 180, flatten: true)
try write(icon, "icon-192.png", size: 192)
try write(icon, "icon-512.png", size: 512)
