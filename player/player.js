// Shared AR player.
// Each artwork folder (ar/<slug>/) only contains a small index.html that loads
// this file, plus manifest.json, target.mind and assets/. Everything that is
// specific to one artwork lives in its manifest.json (see README.md).
//
// Add ?stg to the URL to load manifest.stg.json instead of manifest.json,
// so changes can be tried on a phone without touching the live experience.

// Defaults used when the manifest does not override them.
// These are the values Paramo was tuned with.
const DEFAULTS = {
  mindar: {
    filterMinCF: 0.001,
    filterBeta: 0.01,
    warmupTolerance: 5,
    missTolerance: 5,
  },
  stabilizer: {
    enabled: true,
    wobbleThreshold: 0.008,
    smoothingStrength: 0.6,
    detectionFrames: 6,
  },
  parallax: {
    enabled: true,
    depthScale: 0.3,
    smoothing: 0.85,
    maxDistance: 2.0,
    adaptiveSmoothing: true,
  },
};

// Invisible layer that still hides what is behind it. Used as a "window
// frame" around a painting so layers placed behind the canvas (negative z)
// don't show outside its edges when the phone looks from the side.
AFRAME.registerComponent("occluder", {
  tick: function () {
    const mesh = this.el.getObject3D("mesh");
    if (mesh && mesh.material.colorWrite !== false) {
      mesh.material.colorWrite = false;
      mesh.material.transparent = false;
      mesh.material.needsUpdate = true;
      mesh.renderOrder = -1;
    }
  },
});

// Gentle looping movement for one layer, from its manifest "motion" block:
//   { "type": "sway",   "x": 0.015, "period": 6, "phase": 0.3 }  left-right
//   { "type": "circle", "radius": 0.004, "period": 10, "phase": 0.7, "direction": -1 }
//   { "type": "sway", "x": 0, "y": 0.002, "scale": 0.008, "period": 4.5 }  breathing
//   "flare": 0.07  also widens the layer along its own x by up to 7% (nostrils)
// Distances are in painting widths, period in seconds, phase 0-1 (offsets
// the start so layers don't move in sync). Moves the mesh inside the layer,
// so it adds to depth-parallax instead of fighting it.
AFRAME.registerComponent("layer-motion", {
  schema: {
    type: { default: "sway" },
    x: { default: 0.015 },
    y: { default: 0 },
    radius: { default: 0.004 },
    period: { default: 6 },
    phase: { default: 0 },
    direction: { default: 1 },
    scale: { default: 0 }, // e.g. 0.01 = grows and shrinks by 1% (breathing)
    twinkle: { default: 0 }, // e.g. 0.6 = opacity dips by up to 60% (twinkling stars)
    flare: { default: 0 }, // e.g. 0.07 = widens along its own x by up to 7%, never narrower
  },
  tick: function (time) {
    const mesh = this.el.getObject3D("mesh");
    if (!mesh) return;
    const d = this.data;
    const a = 2 * Math.PI * (time / 1000 / d.period + d.phase);
    let dx, dy;
    if (d.type === "circle") {
      dx = d.radius * Math.cos(a * d.direction);
      dy = d.radius * Math.sin(a * d.direction);
    } else {
      dx = d.x * Math.sin(a);
      dy = d.y * Math.sin(a);
    }
    // extra offset set by a tap reaction (see setupTaps)
    const tap = this.el.tapOffset || { x: 0, y: 0, s: 0 };
    // the layer is scaled to its size, so convert painting widths to mesh units
    const s = this.el.object3D.scale;
    // opening reveal (see setupReveal): while it runs, the layer is pulled
    // back toward the canvas plane, where it lines up with the painting
    let rx = 0, ry = 0, rz = 0, rs = 1;
    const R = REVEAL;
    if (R.active && R.f !== 1 && this.el.basePos) {
      const [bx, by, bz] = this.el.basePos;
      rs = (R.distance - bz * R.f) / (R.distance - bz);
      rx = bx * (rs - 1);
      ry = by * (rs - 1);
      rz = bz * (R.f - 1);
    }
    // offsets are in painting axes; a rotated layer needs them in its own axes
    let ox = dx + tap.x + rx, oy = dy + tap.y + ry;
    const rot = this.el.object3D.rotation.z;
    if (rot) {
      const c = Math.cos(rot), sn = Math.sin(rot);
      [ox, oy] = [ox * c + oy * sn, -ox * sn + oy * c];
    }
    mesh.position.set(ox / s.x, oy / s.y, rz);
    // opacity: twinkle, and fade in during the reveal for layers that ask for it
    if (d.twinkle || this.el.revealFade) {
      if (this.baseOpacity === undefined) this.baseOpacity = mesh.material.opacity;
      let o = this.baseOpacity;
      if (d.twinkle) o *= 1 - d.twinkle * (0.5 + 0.5 * Math.sin(a));
      if (this.el.revealFade && R.active && R.f !== 1) {
        o *= Math.min(1, Math.max(0, (R.f - R.flat) / (1 - R.flat)));
      }
      mesh.material.opacity = o;
    }
    mesh.scale.setScalar((1 + (d.scale ? d.scale * Math.sin(a) : 0) + tap.s) * rs);
    if (d.flare) mesh.scale.x *= 1 + d.flare * (0.5 + 0.5 * Math.sin(a));
    this.velocitySign = Math.cos(a) >= 0 ? 1 : -1;
  },
});

// Slow wave through a layer, like hair drifting in water, from its manifest
// "wave" block: { "amp": 0.004, "period": 6, "freq": 3 }. The plane is
// subdivided and its vertices pushed sideways; the push fades to nothing at
// the plane's borders so the canvas edges stay put. amp in painting widths,
// freq in waves per painting width, period in seconds.
AFRAME.registerComponent("layer-wave", {
  schema: {
    amp: { default: 0.004 },
    period: { default: 6 },
    freq: { default: 3 },
    edge: { default: 0.06 }, // painting widths over which the wave fades out at the borders
  },
  init: function () {
    this.ready = false;
  },
  setup: function (mesh) {
    const geo = new THREE.PlaneGeometry(1, 1, 96, 48);
    mesh.geometry.dispose();
    mesh.geometry = geo;
    this.base = Float32Array.from(geo.attributes.position.array);
    this.geo = geo;
    this.ready = true;
  },
  tick: function (time) {
    const mesh = this.el.getObject3D("mesh");
    if (!mesh) return;
    if (!this.ready || mesh.geometry !== this.geo) this.setup(mesh); // A-Frame may rebuild it
    const d = this.data, s = this.el.object3D.scale;
    const pos = mesh.geometry.attributes.position;
    const b = this.base, arr = pos.array;
    const t = time / 1000 / d.period;
    const ax = d.amp / s.x, ay = (d.amp * 0.6) / s.y;
    for (let i = 0; i < arr.length; i += 3) {
      const u = b[i], v = b[i + 1]; // -0.5..0.5 in plane units
      const px = u * s.x, py = v * s.y; // painting widths
      const ex = Math.min(1, (s.x / 2 - Math.abs(px)) / d.edge);
      const ey = Math.min(1, (s.y / 2 - Math.abs(py)) / d.edge);
      const w = Math.max(0, ex) * Math.max(0, ey);
      const ph = 2 * Math.PI * (py * d.freq - t) + Math.sin(2 * Math.PI * (px * d.freq * 0.7 + t * 0.5));
      arr[i] = u + ax * w * Math.sin(ph);
      arr[i + 1] = v + ay * w * Math.sin(2 * Math.PI * (px * d.freq * 0.8 - t * 0.8) + 1.3);
    }
    pos.needsUpdate = true;
  },
});

// ---------- Opening reveal ----------
// With "reveal" in the manifest, the layers start flat on the painting (so
// it looks like the real canvas), then spread out to their depths with a
// small overshoot, and a soft light sweeps across. It plays when the
// painting is first found, and again if it was lost for a while.
const REVEAL = { active: false, f: 1, distance: 1 };

function makeGlowTexture(color) {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 4;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 256, 0);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(0.42, "rgba(0,0,0,0)");
  grad.addColorStop(0.5, color);
  grad.addColorStop(0.58, "rgba(0,0,0,0)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad; g.fillRect(0, 0, 256, 4);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function setupReveal(manifest) {
  const cfg = manifest.reveal;
  if (!cfg) return;
  const root = document.getElementById("target-root");
  REVEAL.active = true;
  REVEAL.distance = cfg.alignDistance || 1;
  const flat = cfg.flat ?? 0.04; // keep a sliver of depth so layers don't flicker
  REVEAL.flat = flat;
  REVEAL.f = flat;
  const hold = (cfg.hold ?? 0.5) * 1000;
  const duration = (cfg.duration ?? 2.2) * 1000;
  const overshoot = cfg.overshoot ?? 1.15;

  let glow = null;
  if (cfg.glow) {
    const mat = new THREE.MeshBasicMaterial({
      map: makeGlowTexture(cfg.glow.color || "rgba(255,240,210,1)"),
      transparent: true, opacity: 0, depthTest: false, depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    glow = new THREE.Mesh(new THREE.PlaneGeometry(1, cfg.glow.height || 0.5), mat);
    glow.position.z = cfg.glow.z ?? 0.002; // on the canvas plane, drawn over everything
    glow.renderOrder = 2;
    root.object3D.add(glow);
  }

  let playing = false;
  let lostAt = null;
  let played = false;
  const play = () => {
    if (playing) return;
    playing = true;
    played = true;
    REVEAL.f = flat;
    setTimeout(() => {
      animateFor(duration, (t) => {
        // ease out, past 1 by a little, then settle
        const e = t < 0.7 ? easeOut(t / 0.7) * overshoot : overshoot - (overshoot - 1) * easeInOut((t - 0.7) / 0.3);
        REVEAL.f = flat + (1 - flat) * e;
        if (glow) {
          glow.material.map.offset.x = 0.75 - 1.5 * t; // light band crosses left to right
          glow.material.opacity = (cfg.glow.opacity ?? 0.55) * Math.sin(Math.PI * t);
        }
      }, () => {
        REVEAL.f = 1;
        if (glow) glow.material.opacity = 0;
        playing = false;
      });
    }, hold);
  };
  root.addEventListener("targetFound", () => {
    const away = lostAt ? Date.now() - lostAt : Infinity;
    if (!played || away > (cfg.replayAfter ?? 10) * 1000) play();
  });
  root.addEventListener("targetLost", () => { lostAt = Date.now(); });
}

// ---------- Tap reactions ----------
// Layers with "tap": { "type": "ripple" } send rings across the water when
// tapped; "dart" makes the layer shoot sideways and drift back. Taps are
// matched to the nearest tap layer on screen with a generous margin, so
// small things are easy to hit on a phone.

function animateFor(duration, step, done) {
  const t0 = performance.now();
  function frame(now) {
    const t = Math.min(1, (now - t0) / duration);
    step(t);
    if (t < 1) requestAnimationFrame(frame);
    else if (done) done();
  }
  requestAnimationFrame(frame);
}
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function spawnRipples(root, el, cfg) {
  const p = el.object3D.position;
  const k = 1 - p.z; // the layer was shrunk by (1 - z) to line up; undo it to land on the water
  const rings = cfg.rings || 3;
  const size = cfg.size || 0.14;
  for (let i = 0; i < rings; i++) {
    setTimeout(() => {
      const mat = new THREE.MeshBasicMaterial({
        color: cfg.color || "#c8f6ff", transparent: true, opacity: 0.85, depthWrite: false,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 64), mat);
      ring.renderOrder = 1;
      ring.position.set(p.x / k, p.y / k, (cfg.z ?? 0) + 0.002);
      root.object3D.add(ring);
      animateFor(1800, (t) => {
        const r = 0.01 + size * easeOut(t);
        ring.scale.set(r, r * 0.55, 1); // flattened, like a ripple seen at an angle
        mat.opacity = 0.85 * (1 - t);
      }, () => {
        root.object3D.remove(ring);
        ring.geometry.dispose();
        mat.dispose();
      });
    }, i * 280);
  }
  // the pad itself bobs
  el.tapOffset = el.tapOffset || { x: 0, y: 0, s: 0 };
  animateFor(700, (t) => { el.tapOffset.s = 0.12 * Math.sin(Math.PI * t) * (1 - t); });
}

function dart(el, cfg) {
  if (el.darting) return;
  el.darting = true;
  el.tapOffset = el.tapOffset || { x: 0, y: 0, s: 0 };
  const motion = el.components["layer-motion"];
  const dir = cfg.direction || (motion && motion.velocitySign) || -1;
  const dist = cfg.distance || 0.12;
  animateFor(380, (t) => {
    el.tapOffset.x = dir * dist * easeOut(t);
    el.tapOffset.y = 0.01 * Math.sin(Math.PI * t * 3) * (1 - t);
  }, () => {
    animateFor(2600, (t) => {
      el.tapOffset.x = dir * dist * (1 - easeInOut(t));
      el.tapOffset.y = 0;
    }, () => { el.darting = false; });
  });
}

function setupTaps() {
  const sceneEl = document.querySelector("a-scene");
  const root = document.getElementById("target-root");
  const taps = Array.from(root.querySelectorAll("[data-tap]"));
  if (!taps.length) return;
  const c = new THREE.Vector3();
  const corner = new THREE.Vector3();
  window.addEventListener("pointerup", (e) => {
    if (e.target.closest && e.target.closest("a, button")) return;
    if (!root.object3D.visible || !sceneEl.camera) return; // painting not tracked
    const rect = sceneEl.canvas.getBoundingClientRect();
    const toScreen = (v) => [(v.x + 1) / 2 * rect.width + rect.left, (1 - v.y) / 2 * rect.height + rect.top];
    let best = null;
    let bestGap = Infinity;
    for (const el of taps) {
      const o = el.object3D;
      if (!o.visible) continue;
      o.updateMatrixWorld();
      c.setFromMatrixPosition(o.matrixWorld).project(sceneEl.camera);
      if (c.z > 1) continue;
      corner.set(0.5, 0.5, 0).applyMatrix4(o.matrixWorld).project(sceneEl.camera);
      const [cx, cy] = toScreen(c);
      const [kx, ky] = toScreen(corner);
      const half = Math.hypot(kx - cx, ky - cy) * 0.8;
      const gap = Math.hypot(e.clientX - cx, e.clientY - cy) - half;
      if (gap < 45 && gap < bestGap) { best = el; bestGap = gap; }
    }
    if (!best) return;
    const cfg = best.tapConfig;
    if (cfg.type === "ripple") spawnRipples(root, best, cfg);
    else if (cfg.type === "dart") dart(best, cfg);
  });
}

// Turns { a: 1, b: true } into "a: 1; b: true" for A-Frame attributes
function toAttr(obj) {
  return Object.entries(obj)
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

// "?v=<version>" from the manifest, or nothing
function versionQuery(manifest) {
  return manifest.version ? `?v=${encodeURIComponent(manifest.version)}` : "";
}

function getManifestFile() {
  return new URLSearchParams(window.location.search).has("stg")
    ? "manifest.stg.json"
    : "manifest.json";
}

function isIOSDevice() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
}

// Log device info for debugging
console.log(
  `🔍 Device info: iOS=${isIOSDevice()}, UserAgent=${navigator.userAgent}`
);

// Minimalistic audio button for when autoplay is blocked
function addMinimalAudioButton() {
  // Check if button already exists
  if (document.getElementById("minimal-audio-btn")) return;

  const audioBtn = document.createElement("button");
  audioBtn.id = "minimal-audio-btn";
  audioBtn.innerHTML = "🔊";
  audioBtn.style.cssText = `
    position: fixed;
    top: 20px;
    right: 20px;
    background: transparent;
    color: white;
    border: none;
    padding: 8px;
    border-radius: 50%;
    font-size: 20px;
    cursor: pointer;
    z-index: 1000;
    transition: opacity 0.3s ease;
    opacity: 0.8;
    text-shadow: 0 0 4px rgba(0, 0, 0, 0.8);
  `;

  audioBtn.addEventListener("click", () => {
    const ambientAudio = document.getElementById("ambient-audio");
    if (ambientAudio) {
      ambientAudio.volume = Number(ambientAudio.dataset.volume || 0.3);
      ambientAudio
        .play()
        .then(() => {
          console.log("🎵 Audio enabled by user interaction");
          // Hide button after successful audio start
          audioBtn.style.opacity = "0";
          setTimeout(() => audioBtn.remove(), 300);
        })
        .catch(console.error);
    }
  });

  // Hover effect
  audioBtn.addEventListener("mouseenter", () => {
    audioBtn.style.opacity = "1";
  });
  audioBtn.addEventListener("mouseleave", () => {
    audioBtn.style.opacity = "0.8";
  });

  document.body.appendChild(audioBtn);
}

// ========================================
// MAIN APPLICATION FUNCTIONS
// ========================================

// Main AR experience loader
async function loadARExperience(manifest) {
  try {
    console.log("🚀 Starting AR experience...");

    // Only bust caches when the manifest's "version" changes, so phones
    // can reuse downloaded assets on repeat visits.
    const v = versionQuery(manifest);

    // Update loading text
    const loadingEl = document.getElementById("loading");
    loadingEl.innerHTML =
      "<h3>Loading AR Experience...</h3><p>Creating AR scene...</p>";

    // Get references
    const assetsEl = document.getElementById("assets");
    const targetRoot = document.getElementById("target-root");

    // Create assets and overlays
    manifest.overlays.forEach((overlay, index) => {
      try {
        // Create asset
        let assetEl;
        const assetId = `asset-${overlay.id}`;

        if (overlay.url.mp4 || overlay.url.webm) {
          // Simple video asset creation - no fallbacks for debugging
          let finalUrl = overlay.url.mp4 || overlay.url.webm;

          console.log(
            `🎥 Creating video asset for ${overlay.id}: ${finalUrl}`
          );

          // Create video element
          assetEl = document.createElement("video");
          assetEl.src = `${finalUrl}${v}`;
          assetEl.setAttribute("autoplay", "false"); // Don't autoplay, we'll control this
          assetEl.setAttribute("loop", "true");
          assetEl.setAttribute("muted", "true");
          assetEl.setAttribute("playsinline", "true");
          assetEl.setAttribute("crossorigin", "anonymous");
          assetEl.setAttribute("preload", "auto"); // Preload full video for better sync

          // Simplified video event listeners
          assetEl.addEventListener("loadeddata", () => {
            console.log(`✅ Video loaded: ${overlay.id}`);
          });
          assetEl.addEventListener("canplay", () => {
            console.log(`🎬 Video ready: ${overlay.id}`);
            assetEl.play().catch((error) => {
              console.warn(`⚠️ Autoplay prevented: ${overlay.id}`, error);
            });
          });
          assetEl.addEventListener("error", (e) => {
            console.error(`❌ Video error: ${overlay.id}`, e);
          });
        } else {
          // Image asset creation
          console.log(`🖼️ Creating image asset for ${overlay.id}`);
          assetEl = document.createElement("img");
          const imageUrl =
            overlay.url.png ||
            overlay.url.jpg ||
            overlay.url.gif ||
            overlay.url.webp;

          if (!imageUrl) {
            console.warn(
              `⚠️ No supported image format for: ${overlay.id}`
            );
            return;
          }

          assetEl.src = `${imageUrl}${v}`;
          assetEl.setAttribute("crossorigin", "anonymous");

          // Image event listeners
          assetEl.addEventListener("load", () => {
            console.log(`✅ Image loaded: ${overlay.id}`);
          });
          assetEl.addEventListener("error", (e) => {
            console.error(`❌ Image error: ${overlay.id}`, e);
          });
        }

        assetEl.id = assetId;
        assetsEl.appendChild(assetEl);

        // Simple AR element creation - no complex fallbacks for debugging
        const mediaEl = document.createElement(
          overlay.url.mp4 || overlay.url.webm ? "a-video" : "a-image"
        );
        mediaEl.setAttribute("id", overlay.id);
        mediaEl.setAttribute("src", `#${assetId}`);
        mediaEl.setAttribute("position", overlay.position.join(" "));
        mediaEl.setAttribute("scale", overlay.scale.join(" "));
        // optional "rotation": degrees around the axis facing the viewer
        if (overlay.rotation) mediaEl.setAttribute("rotation", `0 0 ${overlay.rotation}`);
        mediaEl.setAttribute("geometry", "primitive: plane");

        if (overlay.url.mp4 || overlay.url.webm) {
          // Chroma key settings come from the overlay's "chroma" block in manifest.json
          const config = overlay.chroma;

          if (config) {
            // Video with chroma key transparency
            console.log(
              `🎬 Creating chroma key (${config.color}) video element for ${overlay.id} with threshold: ${config.threshold}`
            );
            mediaEl.setAttribute(
              "material",
              `transparent: true; opacity: ${
                overlay.opacity || 1.0
              }; alphaTest: 0.1; shader: flat`
            );

            // Apply chroma key with optional background masking
            const chromaKeyAttrs = `color: ${config.color}; threshold: ${config.threshold ?? 0.15}; smoothing: ${config.smoothing ?? 0}`;
            if (config.backgroundMask) {
              console.log(
                `🎭 Applying background mask to ${overlay.id} - only appear over background image`
              );
              mediaEl.setAttribute(
                "chroma-key",
                `${chromaKeyAttrs}; backgroundMask: true; bgScaleX: ${config.backgroundMask[0]}; bgScaleY: ${config.backgroundMask[1]}`
              );
            } else {
              mediaEl.setAttribute("chroma-key", chromaKeyAttrs);
            }
          } else {
            // Video element with basic transparency (for non-chroma backgrounds)
            console.log(
              `🎥 Creating standard video element for ${overlay.id}`
            );
            mediaEl.setAttribute(
              "material",
              `transparent: true; opacity: ${
                overlay.opacity || 1.0
              }; alphaTest: 0.1; shader: flat`
            );
          }
          mediaEl.setAttribute("autoplay", "true");
          mediaEl.setAttribute("loop", "true");
        } else {
          // Image element
          // Optional "alphaTest" (0-1): skip nearly transparent pixels so
          // stacked cut-out layers at different depths don't hide each other
          mediaEl.setAttribute(
            "material",
            `transparent: true; opacity: ${overlay.opacity || 1.0}` +
              (overlay.alphaTest ? `; alphaTest: ${overlay.alphaTest}` : "") +
              (overlay.material ? `; ${overlay.material}` : "") // extra A-Frame material settings
          );
          console.log(`🖼️ Creating image element for ${overlay.id}`);
        }

        // Simple depth-based parallax with conservative settings
        const zPos = overlay.position[2];
        mediaEl.setAttribute(
          "depth-parallax",
          `baseDepth: ${zPos}; ${toAttr({ ...DEFAULTS.parallax, ...manifest.parallax, ...overlay.parallax })}`
        );

        if (overlay.occluder) mediaEl.setAttribute("occluder", "");
        mediaEl.basePos = overlay.position;
        mediaEl.revealFade = !!overlay.revealFade;
        if (manifest.reveal && !overlay.occluder && !overlay.motion && !overlay.tap) {
          mediaEl.setAttribute("layer-motion", "x: 0; y: 0"); // carries the reveal
        }
        if (overlay.motion) mediaEl.setAttribute("layer-motion", toAttr(overlay.motion));
        if (overlay.wave) mediaEl.setAttribute("layer-wave", toAttr(overlay.wave));
        if (overlay.tap) {
          // tap reactions move the layer through layer-motion
          if (!overlay.motion) mediaEl.setAttribute("layer-motion", "x: 0; y: 0");
          mediaEl.setAttribute("data-tap", overlay.tap.type);
          mediaEl.tapConfig = overlay.tap;
        }

        // Start invisible to prevent black frames during loading
        mediaEl.setAttribute("visible", "false");

        targetRoot.appendChild(mediaEl);
        console.log(
          `✅ Added overlay: ${overlay.id} with depth parallax`
        );
      } catch (error) {
        console.error(
          `❌ Failed to create overlay ${overlay.id}:`,
          error
        );
      }
    });

    setupReveal(manifest);

    // Wait for all videos to be ready before showing the scene
    const waitForAllVideosReady = async () => {
      const videos = document.querySelectorAll("video");
      const videoPromises = Array.from(videos).map((video) => {
        return new Promise((resolve) => {
          if (video.readyState >= 3) {
            // HAVE_FUTURE_DATA
            resolve();
          } else {
            const onReady = () => {
              video.removeEventListener("canplay", onReady);
              video.removeEventListener("loadeddata", onReady);
              resolve();
            };
            video.addEventListener("canplay", onReady);
            video.addEventListener("loadeddata", onReady);

            // Fallback timeout
            setTimeout(resolve, 3000);
          }
        });
      });

      try {
        await Promise.all(videoPromises);
        console.log("🎬 All videos ready!");
      } catch (error) {
        console.warn("⚠️ Some videos not ready, continuing...", error);
      }

      // Get all AR elements for final reveal
      const arElements = targetRoot.querySelectorAll("a-video, a-image");

      // Start all videos simultaneously
      const startPromises = Array.from(videos).map((video) => {
        return video.play().catch((error) => {
          console.warn("⚠️ Could not start video:", video.id, error);
        });
      });

      await Promise.all(startPromises);

      // Small delay for synchronization, then show everything at once
      setTimeout(() => {
        arElements.forEach((el) => {
          el.setAttribute("visible", "true");
        });
        setupTaps();
        loadingEl.classList.add("hidden");

        // Start ambient audio when AR experience is ready
        const ambientAudio = document.getElementById("ambient-audio");
        if (ambientAudio) {
          ambientAudio.volume = manifest.audio.volume ?? 0.3;
          ambientAudio
            .play()
            .then(() => {
              console.log("🎵 Ambient audio started successfully");
            })
            .catch((error) => {
              console.log(
                "🔇 Audio autoplay prevented (user interaction required):",
                error.message
              );
              // Show minimalistic audio button when autoplay is blocked
              addMinimalAudioButton();
            });
        }

        console.log("✅ AR experience ready and synchronized!");
      }, 200);
    };

    // Initialize the synchronized experience
    waitForAllVideosReady();
  } catch (error) {
    console.error("❌ Failed to load AR experience:", error);
    document.getElementById("loading").classList.add("hidden");
    const errorEl = document.getElementById("error");
    errorEl.textContent = `Error: ${error.message}`;
    errorEl.classList.remove("hidden");
  }
}


// ========================================
// PAGE SETUP
// ========================================

const INSTAGRAM_ICON =
  '<svg width="10" height="10" viewBox="0 0 24 24" fill="white" style="filter: drop-shadow(0 1px 2px rgba(0,0,0,0.9)); display: block;"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/></svg>';

// Builds the page (overlay UI, audio, A-Frame scene) from the manifest
function buildPage(manifest) {
  const v = versionQuery(manifest);
  const title = manifest.title || "AR";
  document.title = `${title} - AR Experience`;

  let html = "";

  if (manifest.instagram) {
    html += `
    <div class="instagram-link" style="position: fixed !important; bottom: 100px !important; left: 50% !important; transform: translateX(-50%) !important; z-index: 99999 !important; display: inline-flex !important; align-items: center !important; justify-content: center !important; line-height: 1 !important;">
      <a href="${escapeHtml(manifest.instagram.url)}" target="_blank" rel="noopener noreferrer" style="display: inline-flex !important; align-items: center !important; gap: 3px !important; color: white !important; text-decoration: none !important; font-size: 10px !important; font-weight: 300 !important; text-shadow: 0 1px 2px rgba(0,0,0,0.9) !important; transition: all 0.3s ease !important; line-height: 1 !important; padding: 0 !important; margin: 0 !important;">
        ${INSTAGRAM_ICON}
        <span style="display: block; margin: 0; padding: 0;">${escapeHtml(manifest.instagram.label || "")}</span>
      </a>
    </div>`;
  }

  html += `
    <div id="loading" class="loading hidden">
      <h2>Loading ${escapeHtml(title)}...</h2>
      <p>Point your camera at the target image</p>
    </div>
    <div id="error" class="error hidden"></div>`;

  if (manifest.audio) {
    html += `
    <audio id="ambient-audio" preload="auto" loop data-volume="${manifest.audio.volume ?? 0.3}">
      <source src="${escapeHtml(manifest.audio.src + v)}" type="audio/mpeg" />
    </audio>`;
  }

  const target = manifest.target || "target.mind";
  const mindar = toAttr({
    imageTargetSrc: `./${target}${v}`,
    autoStart: true,
    uiLoading: "no",
    uiScanning: "no",
    uiError: "no",
    ...DEFAULTS.mindar,
    ...manifest.mindar,
  });
  const stabilizer = toAttr({ ...DEFAULTS.stabilizer, ...manifest.stabilizer });

  html += `
    <a-scene
      id="ar-scene"
      mindar-image="${mindar}"
      vr-mode-ui="enabled: false"
      device-orientation-permission-ui="enabled: false"
      renderer="alpha: true; antialias: true; colorManagement: true; precision: medium; powerPreference: high-performance"
      style="position: fixed; top: 0; left: 0; width: 100%; height: 100%"
      embedded
    >
      <a-assets id="assets"></a-assets>
      <a-light type="ambient" color="#ffffff" intensity="0.6"></a-light>
      <a-entity
        id="target-root"
        mindar-image-target="targetIndex: 0"
        animation-mixer=""
        tracking-stabilizer="${stabilizer}"
      ></a-entity>
      <a-camera
        position="0 0 0"
        look-controls="enabled: false"
        cursor="rayOrigin: mouse"
        wasd-controls="enabled: false"
      ></a-camera>
    </a-scene>`;

  document.body.insertAdjacentHTML("beforeend", html);
  return document.querySelector("a-scene");
}

function showError(error) {
  console.error("❌ Failed to load AR:", error);
  const loadingEl = document.getElementById("loading");
  if (loadingEl) loadingEl.classList.add("hidden");
  let errorEl = document.getElementById("error");
  if (!errorEl) {
    errorEl = document.createElement("div");
    errorEl.id = "error";
    errorEl.className = "error";
    document.body.appendChild(errorEl);
  }
  errorEl.textContent = `Error: ${error.message}`;
  errorEl.classList.remove("hidden");
}

// Auto-start AR when page loads
document.addEventListener("DOMContentLoaded", async () => {
  console.log("📱 DOM loaded, initializing AR...");

  let manifest;
  try {
    const manifestFile = getManifestFile();
    // no-cache = always ask the server, but reuse the copy if unchanged
    const response = await fetch(`./${manifestFile}`, { cache: "no-cache" });
    if (!response.ok) {
      throw new Error(`Failed to load ${manifestFile}: ${response.status}`);
    }
    manifest = await response.json();
    console.log(`📄 Loaded ${manifestFile}:`, manifest.title);
  } catch (error) {
    showError(error);
    return;
  }

  const scene = buildPage(manifest);

  // Show loading immediately since autoStart is true
  document.getElementById("loading").classList.remove("hidden");

  // Wait for scene to load, then load AR content
  scene.addEventListener(
    "loaded",
    () => {
      console.log("🎬 Scene loaded, loading AR content...");

      loadARExperience(manifest).catch(showError);
    },
    { once: true }
  );
});
