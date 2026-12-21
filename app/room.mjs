import { button, field, node, panel, request } from "./extras.mjs";

// A private LAN connection with no ICE servers. The guest sees only the game
// canvas and can press the second controller's 16 digital buttons.
const signal = (action, data) => request("/api/club/" + action, data);
const keys = new Map(Object.entries({
  ArrowUp:4, ArrowDown:5, ArrowLeft:6, ArrowRight:7,
  KeyZ:0, KeyX:8, KeyA:1, KeyS:9, KeyQ:10, KeyE:11, Enter:3, KeyV:2,
}));
const pad = [0,8,1,9,10,11,12,13,2,3,14,15,4,5,6,7];
const supported = new Set(["nes","fds","snes","megadrive","mastersystem","sega32x",
  "arcade","mame","pce","sgx","psx","saturn","segacd","pcecd","atari2600","atari7800"]);
async function description(pc, offer) {
  const message = offer ? await pc.createOffer() : await pc.createAnswer();
  await pc.setLocalDescription(message);
  for (let n=0; pc.iceGatheringState !== "complete" && n<40; n++)
    await new Promise(resolve => setTimeout(resolve,100));
  if (!pc.localDescription?.sdp.includes("a=candidate:"))
    throw Error("This network didn’t provide a local connection.");
  return pc.localDescription.sdp;
}

function guest() {
  const {dialog, body, status} = panel("Join a private room");
  const code = node("input"), video = node("video");
  code.autocomplete = "off";
  code.maxLength = 24;
  video.autoplay = video.muted = video.playsInline = true;
  video.hidden = true;
  const pc = new RTCPeerConnection({iceServers:[]});
  const abort = new AbortController();
  const signalStop = {signal:abort.signal};
  let timer;
  const cleanup = () => { clearTimeout(timer); pc.close(); abort.abort(); };
  dialog.onclose = cleanup;
  pc.ontrack = event => {
    if (event.track.kind !== "video") return;
    video.srcObject = new MediaStream([event.track]);
    video.hidden = false;
  };
  pc.ondatachannel = ({ channel }) => {
    const held = new Set();
    let prev = 0;
    function send() {
      if (channel.readyState !== "open" || !dialog.open) return;
      let mask = 0;
      for (const key of held) mask |= 1 << key;
      const controller = [...navigator.getGamepads()].find(p => p?.mapping === "standard");
      if (controller) pad.forEach((bit,i) => { if (controller.buttons[i]?.pressed) mask |= 1 << bit; });
      if (prev !== mask) channel.send(String(mask));
      prev = mask;
      requestAnimationFrame(send);
    }
    channel.onopen = () => {
      clearTimeout(timer);
      status.textContent = "Connected as player 2 · Game video only";
      code.blur();
      for (const event of ["keydown","keyup"]) window.addEventListener(event, e => {
        if (!keys.has(e.code)) return;
        e.preventDefault();
        held[event === "keydown" ? "add" : "delete"](keys.get(e.code));
      },signalStop);
      window.addEventListener("blur", () => {
        held.clear();
        prev = 0;
        if (channel.readyState === "open") channel.send("0");
      },signalStop);
      send();
    };
    channel.onclose = () => { status.textContent = "The host closed this room."; cleanup(); };
  };
  const join = button("Connect", async () => {
    const value = code.value.trim().toLowerCase().replaceAll(" ","");
    if (!/^[a-f0-9]{16}$/.test(value)) throw Error("Enter the host’s 16-character room code.");
    join.disabled = true;
    status.textContent = "Connecting…";
    try {
      const offer = await signal("join",{code:value});
      await pc.setRemoteDescription({type:"offer",sdp:offer.sdp});
      const sdp = await description(pc,false);
      timer = setTimeout(() => {
        status.textContent = "Could not connect. Start a fresh room on the same network.";
        cleanup();
      },20000);
      await signal("answer",{code:value,sdp});
    } catch (error) { cleanup(); throw error; }
  }, "primary");
  body.append(node("p","Only join someone you trust on your local network. The two browsers connect directly."),
    field("Room code",code), join, video,
    node("p","Use a standard gamepad or the arrow keys, Z, X, A, S, Q, E, V and Enter."));
  code.focus();
}

export function enableRooms() {
  const join = document.querySelector("#join-room");
  join.hidden = false;
  join.onclick = guest;
  let system, active;
  document.addEventListener("replaylaunch", e => system = e.detail.system);
  const stop = () => active?.();
  document.addEventListener("replayback", stop);
  window.addEventListener("pagehide", stop);
  document.querySelector("#reset").addEventListener("click", stop);
  const screen = document.querySelector("#screen");
  const watcher = new MutationObserver(() => {
    if (!supported.has(system) || !document.querySelector("#status").hidden) return;
    const source = screen.querySelector("iframe")?.contentWindow;
    const player = source?.emulator, canvas = player?.frontend.canvas;
    if (!canvas?.captureStream || !player.gameManager?.simulateInput || document.querySelector("#host-room")) return;
    const host = button("Invite player 2", async () => {
      const { body, dialog, status } = panel("Private room");
      body.append(node("p","Share live game video and the second controller with one person on this network. Anyone with the code can join until it expires. Sound stays on this device."));
      let prev = 0, stream, pc, invitation, timer, connected = false;
      const send = mask => {
        if (source === screen.querySelector("iframe")?.contentWindow)
          for (let i=0; i<16; i++) if ((prev ^ mask) & (1 << i))
            player.gameManager.simulateInput(1,i,(mask >> i) & 1);
        prev = mask;
      };
      const end = () => {
        if (active !== end) return;
        active = null;
        clearTimeout(timer);
        send(0);
        if (invitation && !connected) signal("cancel",invitation).catch(()=>{});
        pc?.close();
        stream?.getTracks().forEach(track => track.stop());
        host.textContent = "Invite player 2";
        host.onclick = invite;
        if (dialog.open) dialog.close();
      };
      active = end;
      dialog.onclose = () => { if (!connected) end(); };
      const invite = host.onclick;
      const create = button("Create room", async () => {
        create.disabled = true;
        status.textContent = "Preparing game video…";
        stream = canvas.captureStream(30);
        pc = new RTCPeerConnection({iceServers:[]});
        pc.addTrack(stream.getVideoTracks()[0],stream);
        const channel = pc.createDataChannel("controller");
        channel.onmessage = ({data}) => {
          if (active !== end || !connected) return;
          if (typeof data === "string" && /^\d{1,5}$/.test(data) && Number(data) <= 65535)
            send(Number(data));
        };
        channel.onclose = end;
        pc.onconnectionstatechange = () => {
          if (["failed","disconnected","closed"].includes(pc.connectionState)) end();
        };
        channel.onopen = () => {
          connected = true;
          clearTimeout(timer);
          host.textContent = "Disconnect player 2";
          host.onclick = end;
          dialog.close();
          source.focus();
        };
        const sdp = await description(pc,true);
        if (active !== end) return;
        invitation = await signal("offer",{sdp});
        if (active !== end) { await signal("cancel",invitation); return; }
        create.remove();
        status.textContent = "Waiting for player 2 · Code expires in two minutes";
        body.append(node("p",invitation.code,"room-code"),
          node("p","Open RasterPlay on the other device and choose Join room."));
        async function poll() {
          try {
            const answer = await signal("poll",invitation);
            if (active !== end) return;
            if (!answer.sdp) timer = setTimeout(poll,900);
            else {
              await pc.setRemoteDescription({type:"answer",sdp:answer.sdp});
              status.textContent = "Connecting…";
              if (!connected) timer = setTimeout(end,20000);
            }
          } catch (error) { status.textContent = error.message; }
        }
        poll();
      }, "primary");
      body.append(create);
    });
    host.id = "host-room";
    document.querySelector(".player-tool-actions").append(host);
  });
  watcher.observe(screen,{attributes:true,subtree:true,childList:true});
}
