import React from 'react';
import { AbsoluteFill, Sequence } from 'remotion';
import { C, SLIDE_FRAMES } from './theme.jsx';
import { Slide01, Slide02, Slide03, Slide04, Slide05, Slide06 } from './slides/BentoSlides.jsx';

export const SLIDE_COMPONENTS = [
  Slide01,
  Slide02,
  Slide03,
  Slide04,
  Slide05,
  Slide06,
];

export const HackathonDeck = () => {
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg }}>
      {SLIDE_COMPONENTS.map((SlideComp, i) => (
        <Sequence key={i} from={i * SLIDE_FRAMES} durationInFrames={SLIDE_FRAMES}>
          <SlideComp />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
