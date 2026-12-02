import Foundation

// Pure parsing for the streamed browser's video (wire contract: one binary WebSocket message per frame — byte 0 flags, bytes 1–8
// float64 LE server time, then ONE H.264 access unit in Annex B form). No UIKit, no CoreMedia: everything here can be tested
// without a decoder. The renderer (`BrowserVideoRenderer`) turns the result into sample buffers.

/// One binary message of `/api/browsers/<id>/stream`.
struct BrowserVideoFrame: Equatable {
    /// Bit 0 of the flags byte. A key frame carries SPS and PPS in front.
    let isKeyFrame: Bool
    /// Server send time, ms since epoch.
    let sentAt: Double
    /// The access unit in Annex B form (start codes).
    let accessUnit: Data

    /// nil when the message is shorter than its header.
    init?(message: Data) {
        let bytes = [UInt8](message)
        guard bytes.count > 9 else { return nil }
        isKeyFrame = bytes[0] & 1 == 1
        var bits: UInt64 = 0
        for index in 0..<8 { bits |= UInt64(bytes[1 + index]) << (8 * UInt64(index)) }
        sentAt = Double(bitPattern: bits)
        accessUnit = Data(bytes[9...])
    }
}

enum H264AnnexB {
    static let nalSPS: UInt8 = 7
    static let nalPPS: UInt8 = 8
    static let nalAUD: UInt8 = 9

    /// The NAL units of an Annex B stream, without their start codes (both 00 00 01 and 00 00 00 01). Bytes before the first start
    /// code are ignored; trailing zero bytes of a unit (the leading zero of a four-byte start code) are cut off.
    static func nalUnits(_ data: Data) -> [Data] {
        let bytes = [UInt8](data)
        var starts: [(code: Int, payload: Int)] = []
        var index = 0
        while index + 2 < bytes.count {
            if bytes[index] == 0, bytes[index + 1] == 0, bytes[index + 2] == 1 {
                starts.append((index, index + 3))
                index += 3
            } else {
                index += 1
            }
        }
        var units: [Data] = []
        for (position, start) in starts.enumerated() {
            var end = position + 1 < starts.count ? starts[position + 1].code : bytes.count
            while end > start.payload, bytes[end - 1] == 0 { end -= 1 }
            if end > start.payload { units.append(Data(bytes[start.payload..<end])) }
        }
        return units
    }

    /// nal_unit_type of a unit (lower five bits of its header byte).
    static func type(_ unit: Data) -> UInt8 {
        guard let first = unit.first else { return 0 }
        return first & 0x1F
    }

    /// The SPS and PPS of an access unit (the first of each), nil when one of them is missing.
    static func parameterSets(_ units: [Data]) -> (sps: Data, pps: Data)? {
        guard let sps = units.first(where: { type($0) == nalSPS }),
              let pps = units.first(where: { type($0) == nalPPS }) else { return nil }
        return (sps, pps)
    }

    /// The picture data of an access unit in AVCC form: every unit prefixed with its length as four bytes big-endian. Parameter
    /// sets and access unit delimiters stay out — they live in the format description.
    static func avcc(_ units: [Data]) -> Data {
        var out = Data()
        for unit in units where ![nalSPS, nalPPS, nalAUD].contains(type(unit)) {
            let length = UInt32(unit.count)
            out.append(contentsOf: [UInt8(length >> 24 & 0xFF), UInt8(length >> 16 & 0xFF), UInt8(length >> 8 & 0xFF), UInt8(length & 0xFF)])
            out.append(unit)
        }
        return out
    }

    /// `avc1.PPCCLL` from the three bytes after the SPS header (profile_idc, constraint flags, level_idc), as the contract names it.
    static func codecString(sps: Data) -> String? {
        let bytes = [UInt8](sps)
        guard bytes.count >= 4 else { return nil }
        return "avc1." + bytes[1...3].map { String(format: "%02x", $0) }.joined()
    }
}
