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

// Asset preloading function with iOS compatibility
function preloadAsset(url, type) {
  return new Promise((resolve, reject) => {
    const cacheBuster = Date.now();
    const fullUrl = `${url}?v=${cacheBuster}`;
    const isIOS = isIOSDevice();

    // Set timeout to avoid hanging on iOS
    const timeout = setTimeout(
      () => {
        console.warn(`⏰ Preload timeout for ${type}: ${url}`);
        resolve(null); // Resolve with null instead of rejecting
      },
      isIOS ? 5000 : 10000
    ); // Shorter timeout on iOS

    if (type === "video") {
      const video = document.createElement("video");
      video.preload = isIOS ? "metadata" : "auto"; // Less aggressive preload on iOS
      video.muted = true;
      video.crossOrigin = "anonymous";
      video.playsInline = true; // Essential for iOS

      const onLoaded = () => {
        clearTimeout(timeout);
        console.log(`✅ Preloaded video: ${url}`);
        resolve(video);
      };

      const onError = (e) => {
        clearTimeout(timeout);
        console.warn(`⚠️ Video preload failed (continuing): ${url}`, e);
        resolve(null); // Continue instead of failing
      };

      // Use single event listener for iOS compatibility
      if (isIOS) {
        video.addEventListener("loadedmetadata", onLoaded);
      } else {
        video.addEventListener("loadeddata", onLoaded);
      }
      video.addEventListener("error", onError);

      video.src = fullUrl;
    } else if (type === "audio") {
      const audio = document.createElement("audio");
      audio.preload = isIOS ? "metadata" : "auto";
      audio.crossOrigin = "anonymous";

      const onLoaded = () => {
        clearTimeout(timeout);
        console.log(`✅ Preloaded audio: ${url}`);
        resolve(audio);
      };

      const onError = (e) => {
        clearTimeout(timeout);
        console.warn(`⚠️ Audio preload failed (continuing): ${url}`, e);
        resolve(null);
      };

      audio.addEventListener("loadedmetadata", onLoaded);
      audio.addEventListener("error", onError);

      audio.src = fullUrl;
    } else {
      // Image preloading
      const img = new Image();
      img.crossOrigin = "anonymous";

      img.onload = () => {
        clearTimeout(timeout);
        console.log(`✅ Preloaded image: ${url}`);
        resolve(img);
      };

      img.onerror = (e) => {
        clearTimeout(timeout);
        console.warn(`⚠️ Image preload failed (continuing): ${url}`, e);
        resolve(null);
      };

      img.src = fullUrl;
    }
  });
}

// ========================================
// MAIN APPLICATION FUNCTIONS
// ========================================

// Main AR experience loader
async function loadARExperience(manifest) {
  try {
    console.log("🚀 Starting AR experience...");

    // Create cache-busting timestamp
    const cacheBuster = Date.now();

    // Update loading text to show preloading
    const loadingEl = document.getElementById("loading");
    loadingEl.innerHTML =
      "<h3>Loading AR Experience...</h3><p>Preloading assets...</p>";

    // Preload all assets with iOS-friendly approach
    console.log("📦 Preloading all assets...");
    const isIOS = isIOSDevice();

    const preloadPromises = manifest.overlays
      .map(async (overlay) => {
        if (overlay.url.mp4 || overlay.url.webm) {
          let baseVideoUrl = overlay.url.mp4 || overlay.url.webm;
          console.log(`🎥 Preloading video: ${baseVideoUrl}`);
          return preloadAsset(baseVideoUrl, "video");
        } else {
          const imageUrl =
            overlay.url.png ||
            overlay.url.jpg ||
            overlay.url.gif ||
            overlay.url.webp;
          if (imageUrl) {
            console.log(`🖼️ Preloading image: ${imageUrl}`);
            return preloadAsset(imageUrl, "image");
          }
        }
      })
      .filter(Boolean);

    // Wait for all assets with global timeout for iOS
    try {
      if (isIOS) {
        // Shorter timeout for iOS to prevent hanging
        await Promise.race([
          Promise.all(preloadPromises),
          new Promise((resolve) =>
            setTimeout(() => {
              console.log(
                "📱 iOS: Continuing with partial asset loading..."
              );
              resolve();
            }, 8000)
          ),
        ]);
      } else {
        await Promise.all(preloadPromises);
      }
      console.log("✅ Asset preloading completed!");
    } catch (error) {
      console.warn(
        "⚠️ Some assets failed to preload, continuing...",
        error
      );
    }

    // Update loading text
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
          assetEl.src = `${finalUrl}?v=${cacheBuster}`;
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

          assetEl.src = `${imageUrl}?v=${cacheBuster}`;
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
          mediaEl.setAttribute(
            "material",
            `transparent: true; opacity: ${overlay.opacity || 1.0}`
          );
          console.log(`🖼️ Creating image element for ${overlay.id}`);
        }

        // Simple depth-based parallax with conservative settings
        const zPos = overlay.position[2];
        mediaEl.setAttribute(
          "depth-parallax",
          `baseDepth: ${zPos}; ${toAttr({ ...DEFAULTS.parallax, ...manifest.parallax, ...overlay.parallax })}`
        );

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
  const cacheBuster = Date.now();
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
      <source src="${escapeHtml(manifest.audio.src)}" type="audio/mpeg" />
    </audio>`;
  }

  const target = manifest.target || "target.mind";
  const mindar = toAttr({
    imageTargetSrc: `./${target}?v=${cacheBuster}`,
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
      renderer="alpha: true; antialias: true; colorManagement: true; physicallyCorrectLights: true; precision: highp; powerPreference: high-performance"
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
    const response = await fetch(`./${manifestFile}?v=${Date.now()}`);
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

      // Small delay to ensure MindAR is initialized
      setTimeout(async () => {
        try {
          await loadARExperience(manifest);
        } catch (error) {
          showError(error);
        }
      }, 2000);
    },
    { once: true }
  );
});
