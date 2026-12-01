import React from 'react';
import { Composition } from 'remotion';
import { FPS, SLIDE_FRAMES, TOTAL_FRAMES } from './theme.jsx';
import { HackathonDeck, SLIDE_COMPONENTS } from './Deck.jsx';
import { DEMO_TOTAL_FRAMES, StudioDemoVideo } from './StudioDemo.jsx';
import { V06_FPS, V06_TOTAL_FRAMES, ZhidianV06Showcase } from './V06Showcase.jsx';
import { V1_FPS, V1_TOTAL_FRAMES, ZhidianV1LaunchFilm } from './V1LaunchFilm.jsx';
import { HOOK_FPS, HOOK_TOTAL_FRAMES, ZhidianV1Hook16x9, ZhidianV1Hook9x16 } from './V1SocialHook.jsx';
import { CINEMA_FPS, CINEMA_TOTAL_FRAMES, V12CinemaFilm } from './V12CinemaFilm.jsx';
import { C_HOOK_FPS, C_HOOK_FRAMES, V12CinemaHook16x9, V12CinemaHook9x16 } from './V12CinemaHook.jsx';

export const RemotionRoot = () => {
  return (
    <>
      <Composition
        id="ZhidianV12CinemaZH"
        component={V12CinemaFilm}
        defaultProps={{ locale: 'zh' }}
        durationInFrames={CINEMA_TOTAL_FRAMES}
        fps={CINEMA_FPS}
        width={1920}
        height={1080}
      />
      <Composition
        id="ZhidianV12CinemaEN"
        component={V12CinemaFilm}
        defaultProps={{ locale: 'en' }}
        durationInFrames={CINEMA_TOTAL_FRAMES}
        fps={CINEMA_FPS}
        width={1920}
        height={1080}
      />
      <Composition
        id="ZhidianV12Hook16x9"
        component={V12CinemaHook16x9}
        durationInFrames={C_HOOK_FRAMES}
        fps={C_HOOK_FPS}
        width={1920}
        height={1080}
      />
      <Composition
        id="ZhidianV12Hook9x16"
        component={V12CinemaHook9x16}
        durationInFrames={C_HOOK_FRAMES}
        fps={C_HOOK_FPS}
        width={1080}
        height={1920}
      />
      <Composition
        id="ZhidianV1LaunchEN"
        component={ZhidianV1LaunchFilm}
        defaultProps={{ locale: 'en' }}
        durationInFrames={V1_TOTAL_FRAMES}
        fps={V1_FPS}
        width={1920}
        height={1080}
      />
      <Composition
        id="ZhidianV1LaunchZH"
        component={ZhidianV1LaunchFilm}
        defaultProps={{ locale: 'zh' }}
        durationInFrames={V1_TOTAL_FRAMES}
        fps={V1_FPS}
        width={1920}
        height={1080}
      />
      <Composition
        id="ZhidianV1Hook16x9"
        component={ZhidianV1Hook16x9}
        durationInFrames={HOOK_TOTAL_FRAMES}
        fps={HOOK_FPS}
        width={1920}
        height={1080}
      />
      <Composition
        id="ZhidianV1Hook9x16"
        component={ZhidianV1Hook9x16}
        durationInFrames={HOOK_TOTAL_FRAMES}
        fps={HOOK_FPS}
        width={1080}
        height={1920}
      />
      <Composition
        id="ZhidianV06Showcase"
        component={ZhidianV06Showcase}
        durationInFrames={V06_TOTAL_FRAMES}
        fps={V06_FPS}
        width={1920}
        height={1080}
      />
      <Composition
        id="HackathonDeck"
        component={HackathonDeck}
        durationInFrames={TOTAL_FRAMES}
        fps={FPS}
        width={1920}
        height={1080}
      />
      <Composition
        id="StudioDemoVideo"
        component={StudioDemoVideo}
        durationInFrames={DEMO_TOTAL_FRAMES}
        fps={FPS}
        width={1920}
        height={1080}
      />
      {SLIDE_COMPONENTS.map((Comp, idx) => {
        const id = `Slide${String(idx + 1).padStart(2, '0')}`;
        return (
          <Composition
            key={id}
            id={id}
            component={() => <Comp noExitFade />}
            durationInFrames={SLIDE_FRAMES}
            fps={FPS}
            width={1920}
            height={1080}
          />
        );
      })}
    </>
  );
};
