import { useEffect, useRef, useState } from 'react';
import { TintSettings } from '../../../domain/tint-settings';
import { type SettingsStore, StoredSettingsError } from '../../../port/settings-store';

// Owns the side panel's settings state and its persistence via the injected SettingsStore
// port. The store instance comes from the composition root (main.tsx) through App's props.
export function useTintSettings(settingsStore: SettingsStore) {
  // No rules until the store's load() resolves; the default theme follows the system scheme
  // meanwhile.
  const [settings, setSettings] = useState<TintSettings>(() => new TintSettings([], TintSettings.DEFAULT_THEME));
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  // Why status is 'failed': a StoredSettingsError (the stored value cannot be read) or the storage
  // API's own failure on the first load().
  const [loadError, setLoadError] = useState<unknown>();
  const saveTail = useRef<Promise<void>>(Promise.resolve());

  // Saves queued or in flight. While there are any, what the panel shows is newer than what storage
  // holds, so change notifications do not start a read.
  const pendingSaves = useRef(0);
  // Bumped by every save and every notification that starts a read: a read started before the latest
  // bump is stale and its result is dropped.
  const revision = useRef(0);
  // Called when the save queue empties; set by the subscribing effect below.
  const catchUp = useRef<() => void>(() => {});

  // Loads the stored settings and follows the changes made to them elsewhere (another window's side
  // panel).
  useEffect(() => {
    // watch() has no unsubscribe, so its listeners stay and check this flag instead.
    let cancelled = false;
    // Whether storage may hold something the panel has not taken in: true until a read is taken, and
    // again after a notification.
    let behind = true;
    // Whether any read has been taken, a value or a failure: until then status is still 'loading'.
    let answered = false;
    setStatus('loading');
    setLoadError(undefined);

    const apply = (next: TintSettings) => {
      behind = false;
      answered = true;
      setSettings(next);
      setLoadError(undefined);
      setStatus('ready');
    };
    const fail = (error: unknown, message: string) => {
      behind = false;
      answered = true;
      setLoadError(error);
      setStatus('failed');
      console.error(message, error);
    };
    const reject = (error: unknown) => {
      // With nothing to keep on screen, any failure has to end 'loading'. This can be a later read
      // than the first one, when a notification overtook that.
      if (!answered) {
        fail(error, '[gcp-console-tint] settings load failed');
      } else if (error instanceof StoredSettingsError) {
        fail(error, '[gcp-console-tint] settings change unreadable');
      } else {
        // Possibly transient: keep what is shown rather than take the editing screen away.
        console.error('[gcp-console-tint] settings reload failed', error);
      }
    };
    const read = () => {
      const started = revision.current;
      const isStale = () => cancelled || revision.current !== started;
      settingsStore
        .load()
        .then((loaded) => {
          if (!isStale()) apply(loaded);
        })
        .catch((error) => {
          if (!isStale()) reject(error);
        });
    };
    // What a notification carries is not used, only the fact of a change: it can arrive after later
    // saves have settled (Firefox delivers a panel's own that way), so its value, or its error, may
    // describe something storage no longer holds.
    const receive = () => {
      if (cancelled) return;
      behind = true;
      if (pendingSaves.current > 0) return;
      revision.current += 1;
      read();
    };

    settingsStore.watch(receive, receive);
    catchUp.current = () => {
      if (!cancelled && behind) read();
    };
    read();

    return () => {
      cancelled = true;
    };
  }, [settingsStore]);

  // The persisted schema version is the store's business; local state holds the same
  // domain value that was handed to save(). `afterSave` runs inside the queue, ahead of any
  // re-read that the emptied queue starts.
  const enqueueSave = (next: TintSettings, afterSave?: () => void): Promise<void> => {
    pendingSaves.current += 1;
    revision.current += 1;
    const result = saveTail.current.then(async () => {
      await settingsStore.save(next);
      afterSave?.();
    });
    const settle = () => {
      pendingSaves.current -= 1;
      if (pendingSaves.current === 0) catchUp.current();
    };
    saveTail.current = result.then(settle, settle);
    return result;
  };

  const save = (next: TintSettings) => {
    setSettings(next);
    void enqueueSave(next).catch((error) => console.error('[gcp-console-tint] settings save failed', error));
  };

  const saveThenApply = (next: TintSettings) => enqueueSave(next, () => setSettings(next));

  // Reads what is persisted once every save queued before this call has settled (a failed one
  // included, as the queue itself carries on past failures). Read-only: it neither joins the save
  // queue, so later saves are not held up behind it, nor touches settings/status — after a failed
  // optimistic save the stored value can differ from what the panel shows, and only the caller
  // decides what to do with that.
  const loadSaved = () => {
    const tail = saveTail.current;
    return tail.then(() => settingsStore.load());
  };

  // Replaces unreadable stored settings with explicit empty ones through the normal save path, so
  // the stored value carries the current stamp and every open content script sees the change (a
  // storage removal would be ignored by them). Rejects, leaving status 'failed', when the write fails.
  const reset = () => {
    const empty = new TintSettings([], TintSettings.DEFAULT_THEME);
    return enqueueSave(empty, () => {
      setSettings(empty);
      setLoadError(undefined);
      setStatus('ready');
    });
  };

  return { settings, status, loadError, save, saveThenApply, loadSaved, reset };
}
