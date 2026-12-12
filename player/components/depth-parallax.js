// Depth-based parallax component for natural movement with stability improvements
AFRAME.registerComponent("depth-parallax", {
  schema: {
    enabled: { type: "boolean", default: true },
    baseDepth: { type: "number", default: 0 }, // Reference depth (0 = no parallax)
    depthScale: { type: "number", default: 0.3 }, // How much depth affects movement
    smoothing: { type: "number", default: 0.85 }, // Movement smoothing
    maxDistance: { type: "number", default: 2.0 }, // Maximum effective distance
    adaptiveSmoothing: { type: "boolean", default: true }, // Enable distance-based smoothing
  },

  init: function () {
    this.targetEntity = this.el.sceneEl.querySelector(
      "[mindar-image-target]"
    );
    this.previousPosition = new THREE.Vector3();
    this.previousRotation = new THREE.Euler();
    this.basePosition = new THREE.Vector3();
    this.baseRotation = new THREE.Euler();
    this.isInitialized = false;
    this.trackingQuality = 1.0;
    this.frameCount = 0;
  },

  tick: function () {
    if (!this.data.enabled || !this.targetEntity) return;

    const targetObject3D = this.targetEntity.object3D;
    const myObject3D = this.el.object3D;
    this.frameCount++;

    // Initialize base position on first frame
    if (!this.isInitialized) {
      this.basePosition.copy(myObject3D.position);
      this.baseRotation.copy(myObject3D.rotation);
      this.previousPosition.copy(myObject3D.position);
      this.previousRotation.copy(myObject3D.rotation);
      this.isInitialized = true;
      return;
    }

    // Estimate distance to target based on scale changes
    const currentScale = targetObject3D.scale.length();
    const estimatedDistance = Math.min(this.data.maxDistance, Math.max(0.1, 1.0 / Math.max(0.1, currentScale - 1.0)));
    
    // Calculate adaptive smoothing based on distance and tracking quality
    let adaptiveSmoothing = this.data.smoothing;
    if (this.data.adaptiveSmoothing) {
      // Increase smoothing when very close (< 0.5 units) or tracking quality is poor
      const distanceFactor = Math.max(0.0, Math.min(1.0, (estimatedDistance - 0.2) / 0.8));
      const qualityFactor = Math.max(0.3, this.trackingQuality);
      adaptiveSmoothing = Math.min(0.95, this.data.smoothing + (1 - distanceFactor) * 0.1 + (1 - qualityFactor) * 0.05);
    }

    // Calculate parallax factor based on Z-depth with distance dampening
    const depth = this.basePosition.z;
    const baseParallaxFactor = 1.0 - depth * this.data.depthScale;
    
    // Reduce parallax effect when very close to prevent wobbling
    const distanceDampening = Math.max(0.2, Math.min(1.0, estimatedDistance / 0.8));
    const parallaxFactor = baseParallaxFactor * distanceDampening;

    // Get target movement (relative to base position)
    const targetPos = new THREE.Vector3();
    targetPos.copy(this.basePosition);

    // Apply parallax scaling to target movement with stability constraints
    const targetMovement = new THREE.Vector3();
    targetMovement.copy(targetObject3D.position);
    
    // Clamp movement to prevent extreme positions
    targetMovement.x = Math.max(-0.5, Math.min(0.5, targetMovement.x));
    targetMovement.y = Math.max(-0.5, Math.min(0.5, targetMovement.y));
    
    targetMovement.multiplyScalar(parallaxFactor);
    targetPos.add(targetMovement);

    // Apply parallax scaling to rotation with dampening
    const targetRot = new THREE.Euler();
    targetRot.copy(this.baseRotation);
    const rotationDampening = Math.max(0.1, distanceDampening);
    targetRot.x += targetObject3D.rotation.x * parallaxFactor * rotationDampening;
    targetRot.y += targetObject3D.rotation.y * parallaxFactor * rotationDampening;
    targetRot.z += targetObject3D.rotation.z * parallaxFactor * rotationDampening;

    // Smooth interpolation to target with adaptive smoothing
    const lerpFactor = 1 - adaptiveSmoothing;
    this.previousPosition.lerp(targetPos, lerpFactor);
    this.previousRotation.x += (targetRot.x - this.previousRotation.x) * lerpFactor;
    this.previousRotation.y += (targetRot.y - this.previousRotation.y) * lerpFactor;
    this.previousRotation.z += (targetRot.z - this.previousRotation.z) * lerpFactor;

    // Apply smoothed values
    myObject3D.position.copy(this.previousPosition);
    myObject3D.rotation.copy(this.previousRotation);

    // Update tracking quality estimation every 30 frames
    if (this.frameCount % 30 === 0) {
      this.updateTrackingQuality(targetObject3D);
    }
  },

  updateTrackingQuality: function(targetObject3D) {
    // Simple tracking quality estimation based on movement stability
    const currentPos = targetObject3D.position;
    if (this.lastTrackedPosition) {
      const movement = currentPos.distanceTo(this.lastTrackedPosition);
      // Lower movement = better tracking quality
      this.trackingQuality = Math.max(0.1, Math.min(1.0, 1.0 - movement * 10));
    }
    this.lastTrackedPosition = currentPos.clone();
  },
});
