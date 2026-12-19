import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Flip } from 'gsap/Flip';
import { SplitText } from 'gsap/SplitText';
import { useGSAP } from '@gsap/react';

let registered = false;

export function ensureGsap() {
  if (registered || typeof window === 'undefined') return;
  gsap.registerPlugin(ScrollTrigger, Flip, SplitText, useGSAP);
  gsap.defaults({ ease: MOTION.ease.default, duration: MOTION.duration.reveal });
  registered = true;
}

export const MOTION = {
  lenisLerp: 0.09,
  scrub: 0.75,
  ease: {
    default: 'power3.out',
    cinematic: 'power4.inOut',
    smooth: 'power2.out',
  },
  duration: {
    micro: 0.2,
    reveal: 0.8,
    cinematic: 1.1,
  },
  stagger: {
    card: 0.075,
    line: 0.06,
  },
} as const;

export { gsap, ScrollTrigger, Flip, SplitText, useGSAP };
