// The streamed browser of the fixture: a WebSocket on /api/browsers/<id>/stream in the display wire contract (v1) — `hello` with the
// window size, `display` after every `size`, binary video messages (flags byte, float64 LE send time, one Annex B access unit) and
// `pong`. Every message the app sends is recorded in `browserState.inputs`; `GET /fixture/browser` reads them, `DELETE` resets.
//
// The video is ONE real H.264 key frame (Baseline, 320×480, SPS + PPS + SEI + IDR) made once with
//   ffmpeg -f lavfi -i "color=c=0xf4f4f4:s=320x480:d=1,drawbox=x=0:y=0:w=102:h=154:color=0x11cc22:t=fill,
//          drawbox=x=0:y=422:w=320:h=58:color=0x2233dd:t=fill" -frames:v 1 -c:v libx264 -profile:v baseline -level 3.0
//          -pix_fmt yuv420p -x264-params keyint=1 -bsf:v h264_mp4toannexb -f h264 frame.h264
// white with a GREEN corner at the top left and a blue stripe at the bottom: whether the app decodes it can be read off a
// screenshot. It is sent again and again as a key frame; the app stretches it onto the window, whatever size that is.
import crypto from "node:crypto";
import { S, browserId, browserState } from "./state.mjs";

const KEY_FRAME = Buffer.from([
  "AAAAAWdCwB7cFA9sBEAAAAMAQAAADIPFi+AAAAABaM4PLIAAAAEGBf//W9xF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjIgYjM1NjA1YSAt",
  "IEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25z",
  "OiBjYWJhYz0wIHJlZj0xIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgxMTEgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhl",
  "ZF9yZWY9MCBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9t",
  "YV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz0xNSBsb29rYWhlYWRfdGhyZWFkcz0yIHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9",
  "MCBibHVyYXlfY29tcGF0PTAgY29uc3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTAgd2VpZ2h0cD0wIGtleWludD0xIGtleWludF9taW49MSBzY2VuZWN1dD00",
  "MCBpbnRyYV9yZWZyZXNoPTAgcmM9Y3JmIG1idHJlZT0wIGNyZj0yMy4wIHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0x",
  "LjQwIGFxPTE6MS4wMACAAAABZYiEBLxGKAAIC8cAATM44AAprycnJycn8P/4KwUQOAQChSDiAAHwANEAAEA0AAQEIHEI9zDiEe5gcBGLuYcBGLuZIKRQADUn",
  "JycnJycnJycnJydddddddMFCqCmuuuuuuuuuuuuuuuuuumCh1BTXXXXXXXXXXXXXXXXXXTBQqgprrrrrrrrrrrrrrrrrrpgodQU1111111111111111110wU",
  "KoKa666666666666666666YKHUFNddddddddddddddddddMFCqCmuuuuuuuuuuuuuuuuuumCh1BTXXXXXXXXXXXX/8f4LQUAcAgFCmXxAAD4DIQAAQDQARYH",
  "EM8sOIZ5eBwEcuWHARy5bW1tbW14fi37BbgBWRQmd/d3XwgBOYwQABEK52ACH20h9ysfgAZVMfzHU4rg1BTXXXXXXXXXXXXNigAGo4GtbW1tbW1rrrrrrrrr",
  "rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr",
  "rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr",
  "rrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrrr+P/8FYKsDgAIAID2WIAAIBoAAgHIQAh0BwEYmWHARiZfgxUsoqX511a2",
  "tra2tra2tra2tra2tra2trNBXHA1ddddddddddddddddddddddddddddddddddddddddddddddddddddddddddeA"
].join(""), "base64");

function wsFrame(opcode, payload) {
  const length = payload.length;
  let header;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}

function videoMessage() {
  const head = Buffer.alloc(9);
  head[0] = 1; // key frame
  head.writeDoubleLE(Date.now(), 1);
  return Buffer.concat([head, KEY_FRAME]);
}

function sendEvent(socket, event, data) {
  socket.write(wsFrame(1, Buffer.from(JSON.stringify({ event, data }))));
}

/** Client frames are masked; one message per frame (the app never fragments). Returns the rest of the buffer. */
function readFrames(buffer, onMessage) {
  while (buffer.length >= 2) {
    const opcode = buffer[0] & 0x0f;
    let length = buffer[1] & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (buffer.length < 4) break;
      length = buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buffer.length < 10) break;
      length = Number(buffer.readBigUInt64BE(2));
      offset = 10;
    }
    const masked = (buffer[1] & 0x80) !== 0;
    const maskAt = offset;
    if (masked) offset += 4;
    if (buffer.length < offset + length) break;
    const payload = Buffer.from(buffer.subarray(offset, offset + length));
    if (masked) for (let i = 0; i < payload.length; i += 1) payload[i] ^= buffer[maskAt + (i % 4)];
    onMessage(opcode, payload);
    buffer = buffer.subarray(offset + length);
  }
  return buffer;
}

/** `server.on("upgrade", …)` of the entry. Returns false for any other path (the entry then refuses the upgrade). */
export function upgradeBrowserStream(req, socket) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname !== `/api/browsers/${browserId}/stream`) return false;
  const key = req.headers["sec-websocket-key"];
  const accept = crypto.createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  const w = Number(url.searchParams.get("w")) || 0;
  const h = Number(url.searchParams.get("h")) || 0;
  if (w && h) browserState.viewport = { width: w, height: h };
  const display = () => ({ w: browserState.viewport.width || 1280, h: browserState.viewport.height || 800, scale: 1 });
  sendEvent(socket, "hello", { id: browserId, kind: "user", label: "", held: false, display: display() });
  socket.write(wsFrame(2, videoMessage()));
  browserState.viewers.add(socket);
  const beat = setInterval(() => socket.write(wsFrame(2, videoMessage())), 500);
  S.timers.push(beat);

  let pending = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    pending = readFrames(Buffer.concat([pending, chunk]), (opcode, payload) => {
      if (opcode === 8) return socket.end(wsFrame(8, Buffer.alloc(0)));
      if (opcode === 9) return socket.write(wsFrame(10, payload));
      if (opcode !== 1) return;
      let message;
      try { message = JSON.parse(payload.toString("utf8")); } catch { return; }
      browserState.inputs.push(message);
      if (message.t === "size") {
        browserState.viewport = { width: Number(message.w) || 0, height: Number(message.h) || 0 };
        sendEvent(socket, "display", display());
        socket.write(wsFrame(2, videoMessage()));
      } else if (message.t === "keyframe") {
        socket.write(wsFrame(2, videoMessage()));
      } else if (message.t === "ping") {
        sendEvent(socket, "pong", { c: message.c, s: Date.now() });
      }
    });
  });
  const close = () => {
    clearInterval(beat);
    browserState.viewers.delete(socket);
  };
  // An app that was killed only sends FIN: without an answer the socket would stay half open and count as a viewer.
  socket.on("end", () => socket.end());
  socket.on("close", close);
  socket.on("error", close);
  return true;
}

/** An event on every open stream, for what stands beside the picture (logins.mjs `browserContainer`). */
export function sayToViewers(event, data) { for (const socket of browserState.viewers) sendEvent(socket, event, data); }

/** Shutdown: an upgraded socket would keep `server.close` waiting. */
export function closeBrowserStreams() {
  for (const socket of browserState.viewers) socket.destroy();
  browserState.viewers.clear();
}
