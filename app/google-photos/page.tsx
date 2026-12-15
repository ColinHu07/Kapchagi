"use client";

import { useEffect, useRef, useState } from 'react';
import { failFlow, preparePicker } from '../lib/google-picker-flow';

export default function GooglePhotosConnection() {
  const [error, setError] = useState('');
  const started = useRef<Promise<string> | null>(null);
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams(location.search);
    const flow = query.get('flow') || '';
    started.current ||= (async () => {
      if (query.get('google') === 'cancelled') throw new Error('Google sign-in was cancelled. Return to your scrapbook to try again.');
      if (query.get('google') === 'error') throw new Error('Google sign-in did not finish. Return to your scrapbook to try again.');
      return preparePicker(flow, localStorage, undefined, query.get('google') === 'connected');
    })();
    void started.current.then(url => { if (active) location.replace(url); }).catch(cause => {
      if (!active) return;
      const message = cause instanceof Error ? cause.message : 'Google Photos could not open. Return to your scrapbook to try again.';
      try { failFlow(localStorage, flow, message); } catch { /* Storage may be disabled. */ }
      setError(message);
    });
    return () => { active = false; };
  }, []);

  return <div className="kapchagi"><header className="site-header"><a className="wordmark" href="/">KAPCHAGI</a></header><main className="google-connection"><h1>Google Photos</h1><p role="status">{error || 'Opening Google Photos…'}</p>{error ? <a className="button primary" href="/" onClick={event => { if (window.opener) { event.preventDefault(); window.close(); } }}>Return to scrapbook</a> : <><p className="small-note">Tap Done once, then switch back to the Kapchagi tab.</p><noscript><p>Enable JavaScript in your browser to connect Google Photos.</p></noscript></>}</main></div>;
}
