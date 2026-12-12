// Chroma key component with optional background masking
AFRAME.registerComponent("chroma-key", {
  schema: {
    color: { type: "color", default: "#000000" },
    threshold: { type: "number", default: 0.15 },
    smoothing: { type: "number", default: 0.1 },
    backgroundMask: { type: "boolean", default: false },
    bgScaleX: { type: "number", default: 1.1625 }, // Background image X scale
    bgScaleY: { type: "number", default: 1.5 }, // Background image Y scale
  },

  init: function () {
    const el = this.el;

    // Wait for the video to load
    el.addEventListener("materialtextureloaded", () => {
      const mesh = el.getObject3D("mesh");
      if (mesh && mesh.material) {
        const material = mesh.material;

        // Create custom shader material for chroma key with optional background masking
        const vertexShader = `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `;

        const fragmentShader = `
          uniform sampler2D map;
          uniform vec3 chromaColor;
          uniform float threshold;
          uniform float smoothing;
          uniform float opacity;
          uniform bool backgroundMask;
          uniform float bgScaleX;
          uniform float bgScaleY;
          varying vec2 vUv;

          void main() {
            vec4 textureColor = texture2D(map, vUv);

            // Chroma key transparency - hard cutoff for complete transparency
            float distance = length(textureColor.rgb - chromaColor);
            float chromaAlpha = distance > threshold ? 1.0 : 0.0;

            // Optional background masking - only appear over background bounds
            float bgAlpha = 1.0;
            if (backgroundMask) {
              // Convert UV to normalized device coordinates centered at 0,0
              vec2 ndc = (vUv - 0.5) * 2.0;

              // Check if within background image bounds
              float bgHalfWidth = bgScaleX / 2.0;
              float bgHalfHeight = bgScaleY / 2.0;

              // Fade out smoothly at background edges
              float fadeZone = 0.1;
              float distFromEdgeX = bgHalfWidth - abs(ndc.x);
              float distFromEdgeY = bgHalfHeight - abs(ndc.y);

              float alphaX = smoothstep(-fadeZone, fadeZone, distFromEdgeX);
              float alphaY = smoothstep(-fadeZone, fadeZone, distFromEdgeY);

              bgAlpha = alphaX * alphaY;
            }

            float finalAlpha = chromaAlpha * bgAlpha;
            gl_FragColor = vec4(textureColor.rgb, textureColor.a * finalAlpha * opacity);
          }
        `;

        const combinedMaterial = new THREE.ShaderMaterial({
          vertexShader: vertexShader,
          fragmentShader: fragmentShader,
          uniforms: {
            map: { value: material.map },
            chromaColor: { value: new THREE.Color(this.data.color) },
            threshold: { value: this.data.threshold },
            smoothing: { value: this.data.smoothing },
            opacity: { value: material.opacity || 1.0 },
            backgroundMask: { value: this.data.backgroundMask },
            bgScaleX: { value: this.data.bgScaleX },
            bgScaleY: { value: this.data.bgScaleY },
          },
          transparent: true,
          side: THREE.DoubleSide,
        });

        mesh.material = combinedMaterial;
      }
    });
  },
});
