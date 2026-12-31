// Mac only: the phone also compiles AppleSpeechEngine.swift, so live transcription stays out of it.
import AVFoundation
import Foundation
import Speech

@available(macOS 26, *)
enum AppleSpeechLive {
  /// Transcribes 16 kHz mono Float32 PCM from standard input until it closes. `onText` gets the
  /// settled text and the words that may still change; the result is the whole settled text.
  static func transcribe(
    _ identifier: String, onText: @escaping @Sendable (String, String) throws -> Void
  ) async throws -> String {
    guard AppleSpeechEngine.isAvailable else { throw AppleSpeechEngine.Failure.unavailable }
    let transcriber = SpeechTranscriber(
      locale: Locale(identifier: identifier),
      transcriptionOptions: [],
      reportingOptions: [.volatileResults],
      attributeOptions: []
    )
    // `prepare` has installed the language; a live start never waits for a download.
    guard await AssetInventory.status(forModules: [transcriber]) == .installed,
      let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
    else { throw AppleSpeechEngine.Failure.unavailable }

    let audio = try LiveAudio(target: format)
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    let collector = Task { () throws -> String in
      var committed: [String] = []
      for try await result in transcriber.results {
        let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
        if result.isFinal, !text.isEmpty { committed.append(text) }
        let settled = committed.joined(separator: " ")
        let tentative = result.isFinal ? "" : text
        try onText(settled.isEmpty || tentative.isEmpty ? settled : settled + " ", tentative)
      }
      return committed.joined(separator: " ")
    }
    do {
      // The analyzer pulls: nothing is read ahead of it, so a slow Mac holds the sender back.
      let inputs = AsyncThrowingStream(unfolding: { try await audio.next() })
      if let lastSampleTime = try await analyzer.analyzeSequence(inputs) {
        try await analyzer.finalizeAndFinish(through: lastSampleTime)
      } else {
        await analyzer.cancelAndFinishNow()
      }
      // The last settled words arrive after the input ends; the results close behind them.
      return try await collector.value
    } catch {
      collector.cancel()
      await analyzer.cancelAndFinishNow()
      _ = try? await collector.value
      throw error
    }
  }
}

/// Standard input as buffers in the analyzer's own format.
@available(macOS 26, *)
private actor LiveAudio {
  private static let queue = DispatchQueue(label: "yunoo-apple-speech.stdin")
  private static let frameBytes = MemoryLayout<Float32>.size

  private let source: AVAudioFormat
  private let target: AVAudioFormat
  private let converter: AVAudioConverter
  private var partial = Data()
  private var ended = false

  init(target: AVAudioFormat) throws {
    guard
      let source = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false),
      let converter = AVAudioConverter(from: source, to: target)
    else { throw AppleSpeechEngine.Failure.unavailable }
    self.source = source
    self.target = target
    self.converter = converter
  }

  func next() async throws -> AnalyzerInput? {
    while !ended {
      let data = try await Self.read()
      ended = data.isEmpty
      partial.append(data)
      let frames = partial.count / Self.frameBytes
      let whole = partial.prefix(frames * Self.frameBytes)
      let converted = try convert(Data(whole), frames: frames)
      partial = Data(partial.dropFirst(whole.count))
      if converted.frameLength > 0 { return AnalyzerInput(buffer: converted) }
    }
    return nil
  }

  /// Once the input has ended, also flushes what a sample rate change still holds.
  private func convert(_ data: Data, frames: Int) throws -> AVAudioPCMBuffer {
    let ratio = target.sampleRate / source.sampleRate
    let capacity = AVAudioFrameCount(Double(frames) * ratio) + 4_096
    guard
      let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity),
      let input = AVAudioPCMBuffer(
        pcmFormat: source, frameCapacity: AVAudioFrameCount(max(frames, 1))),
      let samples = input.floatChannelData
    else { throw CocoaError(.coderInvalidValue) }
    data.withUnsafeBytes { bytes in
      UnsafeMutableRawPointer(samples[0]).copyMemory(
        from: bytes.baseAddress ?? UnsafeRawPointer(samples[0]), byteCount: bytes.count)
    }
    input.frameLength = AVAudioFrameCount(frames)
    let atEnd = ended
    nonisolated(unsafe) var pending = frames > 0 ? input : nil
    var failure: NSError?
    let status = converter.convert(to: output, error: &failure) { _, outStatus in
      if let buffer = pending {
        pending = nil
        outStatus.pointee = .haveData
        return buffer
      }
      outStatus.pointee = atEnd ? .endOfStream : .noDataNow
      return nil
    }
    if status == .error { throw failure ?? CocoaError(.coderInvalidValue) }
    return output
  }

  /// What the pipe holds, up to 64 KB; empty once it is closed. Blocks its own queue, not a task's.
  private static func read() async throws -> Data {
    try await withCheckedThrowingContinuation { continuation in
      queue.async {
        var bytes = [UInt8](repeating: 0, count: 65_536)
        var count = Darwin.read(STDIN_FILENO, &bytes, bytes.count)
        while count < 0 && errno == EINTR {
          count = Darwin.read(STDIN_FILENO, &bytes, bytes.count)
        }
        if count < 0 {
          continuation.resume(throwing: POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO))
        } else {
          continuation.resume(returning: Data(bytes.prefix(count)))
        }
      }
    }
  }
}
