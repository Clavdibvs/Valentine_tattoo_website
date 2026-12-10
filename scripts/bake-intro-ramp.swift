// Bakes the opening clip's speed ramp into the file itself.
//
//   swift scripts/bake-intro-ramp.swift <in.mp4> <out.mp4> [options]
//
//   --start <s>              clip second the cut opens on            (0)
//   --end <s>                clip second it closes on                (the end)
//   --fps <n>                output frame rate                       (60)
//   --ramp <from>,<over>     rate falls from <from>x to 1x in <over> output
//                            seconds, counted from --anchor          (4,2)
//   --anchor <s>             clip second the ramp is counted from    (0)
//   --rotate 180             turn the picture upside down
//   --frame <w>,<h>          size the *whole artwork* has at the clip's own
//                            scale, when the clip is a window cut out of it
//                            (the clip's own size: it is the whole artwork)
//   --mask <x0>,<y0>,<x1>,<y1>   rectangle to paint out, in the clip's own
//                            pixels, as the file is seen before any rotation
//   --feather <px>           softness of the mask's inner edges      (14)
//
// Every option has the value the first two masters were cut with, so a job
// that passes none gets exactly the cut it always got.
//
// ## Why this exists
//
// The ramp used to be applied at runtime with `video.playbackRate`. It worked,
// but it asked the impossible on a phone: the master runs at 24 fps, so at the
// ramp's peak of ~2.9x the browser has to present about 70 frames a second on a
// 60 Hz display. It cannot, so it drops roughly one frame in seven — and it
// drops them on an irregular cadence. That irregularity is what reads as
// stutter. The bitrate and the codec were never the problem.
//
// Baking removes the question. The output carries the ramp in its own
// timestamps, at a constant frame rate the display can actually show, so the
// page plays it at 1x and every frame lands on a refresh.
//
// The audio track is dropped: the clip is muted on the page, so it was bytes
// nobody hears — and on iOS a rate change drags the audio clock into a resync
// that shows up as a visible hitch.
//
// ## The ramp
//
// One shape, three numbers. The rate falls *linearly in output time* from r0
// to 1 over D seconds — that is what reads as a ramp rather than a gear change
// — and the clip then runs untouched. Counting output time τ from the anchor
// a:
//
//   rate(τ) = r0 − (r0 − 1)·τ/D                    for τ ≤ D, then 1
//   v(τ)    = a + r0·τ − (r0 − 1)·τ²/(2D)          clip position showing at τ
//   τ(v)    = D·(r0 − sqrt(r0² − 2(r0 − 1)(v − a)/D)) / (r0 − 1)
//
// so the ramp covers D·(r0 + 1)/2 seconds of clip. The first masters use
// r0 = 4, D = 2, a = 0: five seconds of clip in two, `v = 4τ − ¾τ²`. Which
// numbers a given master gets, and why, is written beside it in
// `build-intro.mjs`; this file only applies them.

import AVFoundation
import Foundation

func fail(_ message: String, code: Int32 = 1) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(code)
}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

let args = CommandLine.arguments
guard args.count >= 3 else {
    fail("usage: bake-intro-ramp <in> <out> [--start s] [--end s] [--fps n] [--ramp from,over] [--anchor s] [--rotate 180] [--frame w,h] [--mask x0,y0,x1,y1] [--feather px]", code: 2)
}
let inputURL = URL(fileURLWithPath: args[1])
let outputURL = URL(fileURLWithPath: args[2])

var options: [String: String] = [:]
var index = 3
while index < args.count {
    let key = args[index]
    guard key.hasPrefix("--"), index + 1 < args.count else { fail("unexpected argument: \(key)", code: 2) }
    options[String(key.dropFirst(2))] = args[index + 1]
    index += 2
}

func number(_ key: String, _ fallback: Double) -> Double {
    guard let raw = options[key] else { return fallback }
    guard let value = Double(raw) else { fail("--\(key) is not a number: \(raw)", code: 2) }
    return value
}

func numbers(_ key: String, count: Int) -> [Double]? {
    guard let raw = options[key] else { return nil }
    let values = raw.split(separator: ",").compactMap { Double($0) }
    guard values.count == count else { fail("--\(key) wants \(count) comma-separated numbers: \(raw)", code: 2) }
    return values
}

let startAt = number("start", 0)
let fps = Int32(number("fps", 60))
let ramp = numbers("ramp", count: 2) ?? [4, 2]
let RATE_FROM = ramp[0]
let RAMP_OVER = ramp[1]
let ANCHOR = number("anchor", 0)
let rotate = number("rotate", 0)
let feather = number("feather", 14)
let maskRect = numbers("mask", count: 4)

guard rotate == 0 || rotate == 180 else { fail("--rotate takes 0 or 180", code: 2) }
guard RATE_FROM >= 1, RAMP_OVER > 0 else { fail("--ramp wants a rate of at least 1 and a positive length", code: 2) }
guard startAt >= ANCHOR else { fail("--start cannot be earlier than --anchor", code: 2) }

let TS: Int32 = 90_000

// ---------------------------------------------------------------------------
// The ramp
// ---------------------------------------------------------------------------

/// Clip position at which the ramp hands over to real time.
let RAMP_UNTIL = ANCHOR + RAMP_OVER * (RATE_FROM + 1) / 2

/// Output time, counted from the anchor, at which clip position `v` arrives.
func outputTime(_ v: Double) -> Double {
    if v >= RAMP_UNTIL { return RAMP_OVER + (v - RAMP_UNTIL) }
    if RATE_FROM == 1 { return v - ANCHOR }
    let under = RATE_FROM * RATE_FROM - 2 * (RATE_FROM - 1) * (v - ANCHOR) / RAMP_OVER
    return RAMP_OVER * (RATE_FROM - max(under, 0).squareRoot()) / (RATE_FROM - 1)
}

/// Its inverse: the clip position showing at output time `t`.
func clipPosition(_ t: Double) -> Double {
    if t >= RAMP_OVER { return RAMP_UNTIL + (t - RAMP_OVER) }
    return ANCHOR + RATE_FROM * t - (RATE_FROM - 1) * t * t / (2 * RAMP_OVER)
}

// ---------------------------------------------------------------------------
// Source
// ---------------------------------------------------------------------------

let asset = AVURLAsset(url: inputURL)
guard let source = asset.tracks(withMediaType: .video).first else { fail("no video track") }
let sourceDuration = CMTimeGetSeconds(asset.duration)
let endAt = min(number("end", sourceDuration), sourceDuration)
guard endAt > startAt else { fail("--end must come after --start", code: 2) }

// The composition does the *spatial* work only — trim, scale, turn. The
// temporal warp is applied below, frame by frame.
//
// It cannot be delegated to `scaleTimeRange`: AVFoundation passes a composition
// whose instructions are passthrough straight through, ignoring the video
// composition's `frameDuration`, so both AVAssetExportSession and
// AVAssetReaderVideoCompositionOutput hand back frames on the source's own
// 24 fps cadence. Stamping those onto a 60 fps grid does not resample them, it
// just plays them faster — the first attempt came out at 1.78s instead of 3.28s.
// Resampling explicitly is the only way to actually get a constant frame rate.
let composition = AVMutableComposition()
guard let track = composition.addMutableTrack(
    withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid
) else { exit(1) }
track.preferredTransform = source.preferredTransform
try track.insertTimeRange(
    CMTimeRange(start: CMTime(seconds: startAt, preferredTimescale: TS),
                end: CMTime(seconds: endAt, preferredTimescale: TS)),
    of: source, at: .zero
)

let outputDuration = outputTime(endAt) - outputTime(startAt)

// Spatial only: the page never shows the clip larger than the backdrop plate it
// resolves into.
//
// Exactly 1080x1920 rather than a scale that preserves the master's ratio —
// that rounded to 1082x1920, and since the page stretches the video to fit
// (`object-fit: fill`, matching the plate) an odd width would be a slight,
// permanent horizontal squeeze against the image it has to register with.
let oriented = source.naturalSize.applying(source.preferredTransform)
let sourceSize = CGSize(width: abs(oriented.width), height: abs(oriented.height))
let portrait = sourceSize.height >= sourceSize.width
let outSize = portrait ? CGSize(width: 1080, height: 1920) : CGSize(width: 1920, height: 1080)

// The output canvas stands for the whole artwork, edge to edge: that is what
// the page crops and lays over the hero plate. A master that *is* the whole
// artwork is simply stretched onto it. One that is a window cut out of the
// artwork — a generator that cover-fits its input and trims the overflow — has
// to land on the part of the canvas it actually shows, or every stroke sits a
// few pixels out from the plate, more the nearer the edge it is.
let frame = numbers("frame", count: 2) ?? [Double(sourceSize.width), Double(sourceSize.height)]
let scaleX = Double(outSize.width) / frame[0]
let scaleY = Double(outSize.height) / frame[1]
let offsetX = (Double(outSize.width) - Double(sourceSize.width) * scaleX) / 2
let offsetY = (Double(outSize.height) - Double(sourceSize.height) * scaleY) / 2

// The scale has to be stated as a layer transform. Setting `renderSize` alone
// does not resize anything — it resizes the *canvas*, and the 4K frame is then
// drawn into it at full size, so all that survives is one corner. On this
// artwork that corner is black, which is exactly how it came out: a last frame
// with a luminance of 0.44 against the master's 3.96.
let videoComposition = AVMutableVideoComposition()
videoComposition.renderSize = outSize
videoComposition.frameDuration = CMTime(value: 1, timescale: 24)

var placement = source.preferredTransform
    .concatenating(CGAffineTransform(scaleX: scaleX, y: scaleY))
    .concatenating(CGAffineTransform(translationX: offsetX, y: offsetY))
if rotate == 180 {
    // About the centre of the canvas: a half turn is the same in either
    // handedness, so there is no axis convention to get wrong.
    placement = placement
        .concatenating(CGAffineTransform(scaleX: -1, y: -1))
        .concatenating(CGAffineTransform(translationX: outSize.width, y: outSize.height))
}

let instruction = AVMutableVideoCompositionInstruction()
instruction.timeRange = CMTimeRange(start: .zero, duration: composition.duration)
let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: track)
layer.setTransform(placement, at: .zero)
instruction.layerInstructions = [layer]
videoComposition.instructions = [instruction]

guard let reader = try? AVAssetReader(asset: composition) else { exit(1) }
let readerOutput = AVAssetReaderVideoCompositionOutput(
    videoTracks: composition.tracks(withMediaType: .video),
    videoSettings: [kCVPixelBufferPixelFormatTypeKey as String:
                        kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]
)
readerOutput.videoComposition = videoComposition
// A masked frame is written into, so it has to be this script's own copy.
readerOutput.alwaysCopiesSampleData = maskRect != nil
reader.add(readerOutput)

// ---------------------------------------------------------------------------
// The mask
// ---------------------------------------------------------------------------
//
// Paints a rectangle of the picture out to black — for something a generated
// clip grew along the way that the artwork it resolves into does not have.
//
// The rectangle is given the way it is seen when the file is opened: in the
// clip's own pixels, before any rotation. Each output pixel is traced back to
// the clip position it shows and weighted by how far inside the rectangle that
// is. A side that lies on the clip's own border has no edge to soften and is
// carried out to the border of the canvas; the others fade over `feather`
// pixels, *inwards*, so nothing outside the rectangle is ever touched and
// nothing ends on a visible line.
//
// Applied to the decoded 4:2:0 frame itself rather than through a compositing
// pass: black is black in any colour space, so the rest of the picture goes
// through exactly as it did before there was a mask.

func smooth(_ t: Double) -> Double {
    let c = min(max(t, 0), 1)
    return c * c * (3 - 2 * c)
}

/// How much of the mask applies at clip coordinate `p`, along one axis.
func coverage(_ p: Double, from lo: Double, to hi: Double, extent: Double) -> Double {
    var weight = 1.0
    if lo > 0 { weight *= smooth((p - lo) / feather) }
    if hi < extent { weight *= smooth((hi - p) / feather) }
    return weight
}

/// How much of one output column or row the mask covers, 0...256, traced back
/// through the placement to the clip coordinate it shows.
func maskProfile(count: Int, offset: Double, scale: Double, from lo: Double, to hi: Double, extent: Double) -> [Int32] {
    (0..<count).map { position in
        let placed = rotate == 180 ? Double(count) - (Double(position) + 0.5) : Double(position) + 0.5
        return Int32((coverage((placed - offset) / scale, from: lo, to: hi, extent: extent) * 256).rounded())
    }
}

/// A pixel is painted out by the product of its column's cover and its row's.
let maskColumns: [Int32] = maskRect.map {
    maskProfile(count: Int(outSize.width), offset: offsetX, scale: scaleX,
                from: $0[0], to: $0[2], extent: Double(sourceSize.width))
} ?? []
let maskRows: [Int32] = maskRect.map {
    maskProfile(count: Int(outSize.height), offset: offsetY, scale: scaleY,
                from: $0[1], to: $0[3], extent: Double(sourceSize.height))
} ?? []

/// Blacks the masked rectangle out of one decoded frame, in place.
@Sendable func paintOut(_ sample: CMSampleBuffer) {
    guard maskRect != nil, let buffer = CMSampleBufferGetImageBuffer(sample) else { return }
    CVPixelBufferLockBaseAddress(buffer, [])
    defer { CVPixelBufferUnlockBaseAddress(buffer, []) }

    // Luma: video range, so black is 16.
    if let base = CVPixelBufferGetBaseAddressOfPlane(buffer, 0) {
        let stride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
        let width = min(CVPixelBufferGetWidthOfPlane(buffer, 0), maskColumns.count)
        let height = min(CVPixelBufferGetHeightOfPlane(buffer, 0), maskRows.count)
        let pixels = base.assumingMemoryBound(to: UInt8.self)
        for y in 0..<height where maskRows[y] > 0 {
            let row = pixels + y * stride
            for x in 0..<width where maskColumns[x] > 0 {
                let keep = 256 - ((maskRows[y] * maskColumns[x]) >> 8)
                let value = Int32(row[x]) - 16
                row[x] = UInt8(clamping: 16 + ((value * keep) >> 8))
            }
        }
    }

    // Chroma: interleaved Cb/Cr at half resolution, neutral at 128.
    if let base = CVPixelBufferGetBaseAddressOfPlane(buffer, 1) {
        let stride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 1)
        let width = min(CVPixelBufferGetWidthOfPlane(buffer, 1), maskColumns.count / 2)
        let height = min(CVPixelBufferGetHeightOfPlane(buffer, 1), maskRows.count / 2)
        let pixels = base.assumingMemoryBound(to: UInt8.self)
        for y in 0..<height where maskRows[y * 2] > 0 {
            let row = pixels + y * stride
            for x in 0..<width where maskColumns[x * 2] > 0 {
                let keep = 256 - ((maskRows[y * 2] * maskColumns[x * 2]) >> 8)
                for channel in 0..<2 {
                    let value = Int32(row[x * 2 + channel]) - 128
                    row[x * 2 + channel] = UInt8(clamping: 128 + ((value * keep) >> 8))
                }
            }
        }
    }
}

/// The next decoded frame, already cleaned — each one exactly once, however
/// many output slots it goes on to fill.
func nextFrame() -> CMSampleBuffer? {
    guard let sample = readerOutput.copyNextSampleBuffer() else { return nil }
    paintOut(sample)
    return sample
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

try? FileManager.default.removeItem(at: outputURL)
guard let writer = try? AVAssetWriter(outputURL: outputURL, fileType: .mp4) else { exit(1) }

// Bitrate scaled to the pixel count, at roughly the master's density.
let bitrate = Int(outSize.width * outSize.height * Double(fps) * 0.07)
let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264,
    AVVideoWidthKey: Int(outSize.width),
    AVVideoHeightKey: Int(outSize.height),
    AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: bitrate,
        AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
        AVVideoMaxKeyFrameIntervalKey: Int(fps),
        // No B-frames. They would save a little size, but they cost the decoder
        // a reordering buffer and the extra latency that comes with it — the
        // wrong trade for a clip whose whole purpose is to play without a hitch
        // on a phone.
        AVVideoAllowFrameReorderingKey: false,
        AVVideoExpectedSourceFrameRateKey: Int(fps),
    ],
])
writerInput.expectsMediaDataInRealTime = false
writer.add(writerInput)
writer.shouldOptimizeForNetworkUse = true   // moov atom first: playback starts on the first bytes

guard reader.startReading(), writer.startWriting() else {
    fail("could not start: \(reader.error?.localizedDescription ?? "")")
}
writer.startSession(atSourceTime: .zero)

/*
 * The resample.
 *
 * One pass, streaming. For each slot on the output grid the clip position it
 * should be showing is computed from the inverse ramp; the reader is advanced
 * until it holds the newest source frame at or before that position, and that
 * frame is written with the slot's timestamp.
 *
 * Both timelines run forwards, so the source is never rewound and only one
 * frame is ever held. Where the ramp is fast several source frames are stepped
 * over between slots; where it is slow the same frame is written to more than
 * one slot. Either way every slot is filled, which is what makes the output a
 * genuine constant frame rate rather than source frames with new labels.
 */
let totalFrames = Int((outputDuration * Double(fps)).rounded())
var written = 0
var current: CMSampleBuffer? = nextFrame()
var pending: CMSampleBuffer? = nextFrame()

let queue = DispatchQueue(label: "bake")
let done = DispatchSemaphore(value: 0)
writerInput.requestMediaDataWhenReady(on: queue) {
    while writerInput.isReadyForMoreMediaData {
        guard written < totalFrames, let frame = current else {
            writerInput.markAsFinished()
            writer.finishWriting { done.signal() }
            return
        }

        // Composition time is clip position measured from the trim point.
        let wanted = clipPosition(Double(written) / Double(fps) + outputTime(startAt)) - startAt

        while let next = pending,
              CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(next)) <= wanted {
            current = next
            pending = nextFrame()
        }

        var timing = CMSampleTimingInfo(
            duration: CMTime(value: 1, timescale: fps),
            presentationTimeStamp: CMTime(value: CMTimeValue(written), timescale: fps),
            decodeTimeStamp: .invalid
        )
        var retimed: CMSampleBuffer?
        CMSampleBufferCreateCopyWithNewTiming(
            allocator: kCFAllocatorDefault, sampleBuffer: current ?? frame,
            sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleBufferOut: &retimed
        )
        if let retimed { writerInput.append(retimed) }
        written += 1
    }
}
done.wait()

if writer.status != .completed {
    fail("write failed: \(writer.error?.localizedDescription ?? "unknown")")
}

// Moving the index to the front of the file (`shouldOptimizeForNetworkUse`) is
// done through a scratch copy, `<out>.sb-…`, and current systems leave it
// beside the result. In `public/` that would be two megabytes deployed for
// nobody, so it is swept up here.
let outputFolder = outputURL.deletingLastPathComponent()
let scratchPrefix = outputURL.lastPathComponent + ".sb-"
for name in (try? FileManager.default.contentsOfDirectory(atPath: outputFolder.path)) ?? []
where name.hasPrefix(scratchPrefix) {
    try? FileManager.default.removeItem(at: outputFolder.appendingPathComponent(name))
}

let outDuration = CMTimeGetSeconds(AVURLAsset(url: outputURL).duration)
print(String(format: "%.4f %d", outDuration, written))
