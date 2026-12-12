// Minimal wobble suppression - only activates when actual wobbling is detected
AFRAME.registerComponent("tracking-stabilizer", {
  schema: {
    enabled: { type: "boolean", default: true },
    wobbleThreshold: { type: "number", default: 0.01 }, // Movement threshold to detect wobbling
    smoothingStrength: { type: "number", default: 0.7 }, // How much to smooth when wobbling
    detectionFrames: { type: "number", default: 8 }, // Frames to analyze for wobble detection
  },

  init: function () {
    this.positionHistory = [];
    this.smoothedPosition = new THREE.Vector3();
    this.smoothedRotation = new THREE.Euler();
    this.isInitialized = false;
    this.isWobbling = false;
  },

  tick: function () {
    if (!this.data.enabled) return;

    const object3D = this.el.object3D;

    if (!this.isInitialized) {
      this.smoothedPosition.copy(object3D.position);
      this.smoothedRotation.copy(object3D.rotation);
      this.isInitialized = true;
      return;
    }

    // Track recent positions
    this.positionHistory.push(object3D.position.clone());
    if (this.positionHistory.length > this.data.detectionFrames) {
      this.positionHistory.shift();
    }

    // Detect wobbling by analyzing movement variance
    if (this.positionHistory.length >= this.data.detectionFrames) {
      let totalMovement = 0;
      let maxMovement = 0;
      
      for (let i = 1; i < this.positionHistory.length; i++) {
        const movement = this.positionHistory[i].distanceTo(this.positionHistory[i-1]);
        totalMovement += movement;
        maxMovement = Math.max(maxMovement, movement);
      }
      
      const avgMovement = totalMovement / (this.positionHistory.length - 1);
      const movementVariance = maxMovement - avgMovement;
      
      // We're wobbling if there's high variance in movement OR consistently high movement
      this.isWobbling = (movementVariance > this.data.wobbleThreshold * 0.5) || 
                       (avgMovement > this.data.wobbleThreshold);
    }

    // Only apply smoothing when wobbling is detected
    if (this.isWobbling) {
      // Smooth toward current position
      this.smoothedPosition.lerp(object3D.position, 1 - this.data.smoothingStrength);
      this.smoothedRotation.x += (object3D.rotation.x - this.smoothedRotation.x) * (1 - this.data.smoothingStrength);
      this.smoothedRotation.y += (object3D.rotation.y - this.smoothedRotation.y) * (1 - this.data.smoothingStrength);
      this.smoothedRotation.z += (object3D.rotation.z - this.smoothedRotation.z) * (1 - this.data.smoothingStrength);
      
      // Apply smoothed position
      object3D.position.copy(this.smoothedPosition);
      object3D.rotation.copy(this.smoothedRotation);
    } else {
      // Normal tracking - update smoothed position to match current
      this.smoothedPosition.copy(object3D.position);
      this.smoothedRotation.copy(object3D.rotation);
    }
  },
});
