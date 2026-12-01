import React from 'react';
import { Composition } from 'remotion';
import { Flow, FPS, TOTAL } from './Flow.jsx';

export const Root = () => <Composition id="Flow" component={Flow} durationInFrames={TOTAL} fps={FPS} width={1920} height={1080} />;
