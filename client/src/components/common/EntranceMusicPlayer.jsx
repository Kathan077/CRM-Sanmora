'use client';

import { useEffect } from 'react';
import { playLoginAudio, checkAndResumeLoginAudio, stopLoginAudio, isAudioPlaying } from '../../utils/loginAudio';

/**
 * Pure Background Login Audio Handler
 * Plays background song seamlessly on login without any UI elements.
 */
export default function EntranceMusicPlayer({ user }) {
  useEffect(() => {
    // If not logged in, stop any playing audio immediately
    if (!user) {
      stopLoginAudio();
      sessionStorage.removeItem('crm_login_audio_start_time');
      return;
    }

    let attached = false;
    const events = ['click', 'pointerdown', 'touchstart', 'keydown'];

    const detachListeners = () => {
      if (!attached) return;
      attached = false;
      events.forEach(evt => {
        window.removeEventListener(evt, handleUserInteraction, { capture: true });
      });
    };

    const checkAndSyncAudio = () => {
      const startTimeStr = sessionStorage.getItem('crm_login_audio_start_time');
      if (!startTimeStr) {
        detachListeners();
        return;
      }

      const startTime = parseInt(startTimeStr, 10);
      const elapsed = Date.now() - startTime;
      const remaining = 60000 - elapsed;

      if (remaining > 0) {
        playLoginAudio(remaining);
        checkAndResumeLoginAudio();
        if (isAudioPlaying()) {
          detachListeners();
        }
      } else {
        stopLoginAudio();
        sessionStorage.removeItem('crm_login_audio_start_time');
        detachListeners();
      }
    };

    // 1. Initial check on component mount (works on navigation & page refresh)
    checkAndSyncAudio();

    // 2. Attach interaction listener ONLY when pending login audio exists
    function handleUserInteraction() {
      if (user) {
        checkAndSyncAudio();
      }
    }

    if (sessionStorage.getItem('crm_login_audio_start_time') && !isAudioPlaying()) {
      attached = true;
      events.forEach(evt => {
        window.addEventListener(evt, handleUserInteraction, { capture: true, passive: true });
      });
    }

    return () => {
      detachListeners();
    };
  }, [user]);

  // Renders 0 UI elements
  return null;
}
