# Voluma development guidance

These instructions apply across Voluma. For each change, select and read the relevant installed skills before changing rendering, motion, or UI. Use the project copies under `.agents/skills/` or find the same skill names in the session's installed skill registry. Apply the guidance to the versions and APIs already in the project.

- **Ponytail.** Read [ponytail](.agents/skills/ponytail/AGENTS.md) and apply its minimal, concise, test-backed coding discipline across all tasks.
- **Three.js.** Start with [threejs-performance](.agents/skills/threejs-performance/SKILL.md) for scene or rendering performance and [threejs-react-three-fiber](.agents/skills/threejs-react-three-fiber/SKILL.md) for Canvas and React integration. Read the related Three.js skill for animation, geometry, lighting, materials, textures, loaders, or interaction when working in those areas.
- **GSAP.** Read [gsap-performance](.agents/skills/gsap-performance/SKILL.md) for motion performance, [gsap-core](.agents/skills/gsap-core/SKILL.md) for tween design, and the relevant React, timeline, gesture, or ScrollTrigger skill when that API is in scope. Use CSS or WAAPI for straightforward UI transitions. A skill reference does not require adding GSAP to the runtime.
- **Emil Kowalski.** Start with [emil-design-eng](.agents/skills/emil-design-eng/SKILL.md) for UI polish. Use [animate](.agents/skills/animate/SKILL.md) to build motion, [animation-performance](.agents/skills/animation-performance/SKILL.md) to diagnose dropped frames, [gestures](.agents/skills/gestures/SKILL.md) for touch and drag, and [review-animations](.agents/skills/review-animations/SKILL.md) to review motion. Use [mobile-native](.agents/skills/mobile-native/SKILL.md) for phone layout and touch behavior.

## Rendering and interaction standards

- Preserve Voluma's editorial design, reading behavior, and navigation. Use motion to clarify feedback, movement, or a change of state. Do not delay navigation or input while an animation runs.
- Prefer transforms and opacity. Specify transition properties, batch DOM reads before writes, and keep per-frame values out of React state. Keep gestures interruptible and restrict decorative hover behavior to devices with a fine pointer.
- Target 60 FPS where practical, with about 16.7 ms per frame at 60 Hz. Bound render resolution, avoid needless allocations or updates in frame loops, and suspend decorative work while hidden or idle when the interaction allows it. Clean up observers, frame callbacks, animation contexts, and GPU resources.
- Preserve keyboard focus, accessible names, touch controls, and reduced-motion behavior. Ensure the same action remains available when decorative motion is skipped.
- When verification is authorized, run the relevant project checks and exercise the affected interactions at desktop and phone widths. Profile frame pacing on representative hardware before claiming a frame rate or saying stutter is resolved. Report any checks that were skipped or blocked.
