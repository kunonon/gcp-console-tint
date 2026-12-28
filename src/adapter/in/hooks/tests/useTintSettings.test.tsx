import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectRule } from '../../../../domain/project-rule';
import { TintSettings } from '../../../../domain/tint-settings';
import { type SettingsStore, StoredSettingsError } from '../../../../port/settings-store';
import { useTintSettings } from '../useTintSettings';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

const noSettings = () => new TintSettings([], 'auto');
const withRule = (pattern: string) => new TintSettings([ProjectRule.create('exact', pattern)], 'auto');

function makeStore(overrides: Partial<SettingsStore> = {}): SettingsStore {
  return {
    load: async () => noSettings(),
    save: async () => {},
    watch: () => {},
    exportJson: () => '{}',
    importJson: () => noSettings(),
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useTintSettings', () => {
  it('reports loading until load resolves, then reports ready', async () => {
    const load = deferred<TintSettings>();
    const loaded = withRule('loaded');
    const store = makeStore({ load: () => load.promise });
    const { result } = renderHook(() => useTintSettings(store));

    expect(result.current.status).toBe('loading');
    await act(async () => {
      load.resolve(loaded);
      await load.promise;
    });

    expect(result.current.status).toBe('ready');
    expect(result.current.settings).toBe(loaded);
  });

  it('reports a load failure and logs its cause', async () => {
    const load = deferred<TintSettings>();
    const error = new Error('storage unavailable');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = makeStore({ load: () => load.promise });
    const { result } = renderHook(() => useTintSettings(store));

    await act(async () => {
      load.reject(error);
      await load.promise.catch(() => {});
    });

    expect(result.current.status).toBe('failed');
    expect(result.current.loadError).toBe(error);
    expect(log).toHaveBeenCalledWith('[gcp-console-tint] settings load failed', error);
  });

  it('hands over a StoredSettingsError from load as loadError', async () => {
    const error = new StoredSettingsError({ reason: 'not-settings' }, 'not-a-settings-record');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = makeStore({ load: () => Promise.reject(error) });
    const { result } = renderHook(() => useTintSettings(store));

    await waitFor(() => expect(result.current.status).toBe('failed'));
    expect(result.current.loadError).toBe(error);
  });

  describe('reset', () => {
    const unreadable = new StoredSettingsError({ reason: 'not-settings' }, null);

    it('saves empty settings under the default theme, then reports ready with them and clears loadError', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const write = deferred<void>();
      const save = vi.fn((_settings: TintSettings) => write.promise);
      const store = makeStore({ load: () => Promise.reject(unreadable), save });
      const { result } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('failed'));

      let pending!: Promise<void>;
      act(() => {
        pending = result.current.reset();
      });
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      const saved = save.mock.calls[0]![0];
      expect(saved.projectRules).toHaveLength(0);
      expect(saved.theme).toBe(TintSettings.DEFAULT_THEME);
      // Still failed until storage has the value.
      expect(result.current.status).toBe('failed');

      await act(async () => {
        write.resolve(undefined);
        await pending;
      });
      expect(result.current.status).toBe('ready');
      expect(result.current.settings).toBe(saved);
      expect(result.current.loadError).toBeUndefined();
    });

    it('rejects when the write fails and stays failed with the same loadError', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const error = new Error('write failed');
      const store = makeStore({ load: () => Promise.reject(unreadable), save: () => Promise.reject(error) });
      const { result } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('failed'));

      await act(async () => {
        await expect(result.current.reset()).rejects.toBe(error);
      });
      expect(result.current.status).toBe('failed');
      expect(result.current.loadError).toBe(unreadable);
    });
  });

  it('ignores a stale load after the settings store changes', async () => {
    const staleLoad = deferred<TintSettings>();
    const activeLoad = deferred<TintSettings>();
    const active = withRule('active');
    const staleLoadFn = vi.fn(() => staleLoad.promise);
    const activeLoadFn = vi.fn(() => activeLoad.promise);
    const staleStore = makeStore({ load: staleLoadFn });
    const activeStore = makeStore({ load: activeLoadFn });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result, rerender } = renderHook(({ store }: { store: SettingsStore }) => useTintSettings(store), {
      initialProps: { store: staleStore },
    });

    expect(staleLoadFn).toHaveBeenCalledTimes(1);
    rerender({ store: activeStore });
    expect(activeLoadFn).toHaveBeenCalledTimes(1);
    await act(async () => {
      activeLoad.resolve(active);
      await activeLoad.promise;
    });
    await act(async () => {
      staleLoad.resolve(withRule('stale'));
      await staleLoad.promise;
    });

    expect(result.current.status).toBe('ready');
    expect(result.current.settings).toBe(active);
    expect(log).not.toHaveBeenCalled();
  });

  it('ignores the first load when StrictMode replays the mount effect', async () => {
    const firstLoad = deferred<TintSettings>();
    const secondLoad = deferred<TintSettings>();
    const load = vi.fn().mockReturnValueOnce(firstLoad.promise).mockReturnValueOnce(secondLoad.promise);
    const store = makeStore({ load });
    const active = withRule('second load');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => useTintSettings(store), { reactStrictMode: true });

    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('loading');

    await act(async () => {
      secondLoad.resolve(active);
      await secondLoad.promise;
    });
    expect(result.current.status).toBe('ready');
    expect(result.current.settings).toBe(active);

    await act(async () => {
      firstLoad.resolve(withRule('stale first load'));
      await firstLoad.promise;
    });
    expect(result.current.status).toBe('ready');
    expect(result.current.settings).toBe(active);
    expect(log).not.toHaveBeenCalled();
  });

  it('waits for an ordinary save before persisting and applying an import', async () => {
    const firstWrite = deferred<void>();
    const secondWrite = deferred<void>();
    const writes = [firstWrite, secondWrite];
    const save = vi.fn((_settings: TintSettings) => writes.shift()!.promise);
    const store = makeStore({ save });
    const { result } = renderHook(() => useTintSettings(store));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const edit = withRule('edit');
    const imported = withRule('imported');
    act(() => result.current.save(edit));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

    let importSave!: Promise<void>;
    act(() => {
      importSave = result.current.saveThenApply(imported);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.settings).toBe(edit);

    await act(async () => {
      firstWrite.resolve(undefined);
      await firstWrite.promise;
    });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(result.current.settings).toBe(edit);

    await act(async () => {
      secondWrite.resolve(undefined);
      await importSave;
    });
    expect(result.current.settings).toBe(imported);
  });

  it('does not apply a failed import and allows a later import to retry', async () => {
    const ordinaryWrite = deferred<void>();
    const failedImportWrite = deferred<void>();
    const retryWrite = deferred<void>();
    const writes = [ordinaryWrite, failedImportWrite, retryWrite];
    const save = vi.fn((_settings: TintSettings) => writes.shift()!.promise);
    const store = makeStore({ save });
    const { result } = renderHook(() => useTintSettings(store));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const edit = withRule('edit');
    act(() => result.current.save(edit));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    let failedImport!: Promise<void>;
    act(() => {
      failedImport = result.current.saveThenApply(withRule('failed import'));
    });
    await act(async () => {
      ordinaryWrite.resolve(undefined);
      await ordinaryWrite.promise;
    });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));

    const error = new Error('write failed');
    await act(async () => {
      failedImportWrite.reject(error);
      await expect(failedImport).rejects.toBe(error);
    });
    expect(result.current.settings).toBe(edit);

    let retry!: Promise<void>;
    const imported = withRule('retry');
    act(() => {
      retry = result.current.saveThenApply(imported);
    });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
    expect(result.current.settings).toBe(edit);
    await act(async () => {
      retryWrite.resolve(undefined);
      await retry;
    });
    expect(result.current.settings).toBe(imported);
  });

  it('catches ordinary save rejection while keeping the optimistic settings', async () => {
    const write = deferred<void>();
    const save = vi.fn((_settings: TintSettings) => write.promise);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = makeStore({ save });
    const { result } = renderHook(() => useTintSettings(store));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const next = withRule('optimistic');
    act(() => result.current.save(next));
    expect(result.current.settings).toBe(next);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const error = new Error('write failed');
    await act(async () => {
      write.reject(error);
      await write.promise.catch(() => {});
    });

    expect(result.current.settings).toBe(next);
    expect(log).toHaveBeenCalledWith('[gcp-console-tint] settings save failed', error);
  });

  it('returns synchronous save failures as rejections and recovers the queue for retry', async () => {
    const error = new Error('synchronous failure');
    const save = vi.fn((_settings: TintSettings): Promise<void> => {
      if (save.mock.calls.length === 1) throw error;
      return Promise.resolve();
    });
    const store = makeStore({ save });
    const { result } = renderHook(() => useTintSettings(store));
    await waitFor(() => expect(result.current.status).toBe('ready'));

    const failed = withRule('failed');
    let firstAttempt!: Promise<void>;
    act(() => {
      firstAttempt = result.current.saveThenApply(failed);
    });
    await act(async () => {
      await expect(firstAttempt).rejects.toBe(error);
    });
    expect(result.current.settings.projectRules).toHaveLength(0);

    const retry = withRule('retry');
    let retryAttempt!: Promise<void>;
    act(() => {
      retryAttempt = result.current.saveThenApply(retry);
    });
    await act(async () => {
      await retryAttempt;
    });
    expect(result.current.settings).toBe(retry);
  });

  describe('changes saved elsewhere', () => {
    // Holds one stored value and notifies every watcher of each save, as browser.storage does.
    function sharedStore() {
      let stored = noSettings();
      const listeners: ((settings: TintSettings) => void)[] = [];
      return makeStore({
        load: async () => stored,
        save: async (next) => {
          stored = next;
          for (const listener of listeners) listener(next);
        },
        watch: (onChange) => {
          listeners.push(onChange);
        },
      });
    }

    // A store whose notifications the test sends by hand. Its load() answers with the persisted
    // value: what was last saved, or what `change` wrote as another window would.
    function watchedStore(save: SettingsStore['save'] = async () => {}) {
      let stored = noSettings();
      let onChange!: (settings: TintSettings) => void;
      let onError!: (error: unknown) => void;
      const load = vi.fn<SettingsStore['load']>(async () => stored);
      const store = makeStore({
        load,
        save: async (next) => {
          await save(next);
          stored = next;
        },
        watch: (change, error) => {
          onChange = change;
          onError = error;
        },
      });
      return {
        store,
        load,
        stored: () => stored,
        // Delivers a notification without touching the persisted value, as a late one does.
        notify: (value: TintSettings) => act(async () => onChange(value)),
        change: (next: TintSettings) =>
          act(async () => {
            stored = next;
            onChange(next);
          }),
        refuse: (error: unknown) => act(async () => onError(error)),
      };
    }

    const patterns = (settings: TintSettings) => settings.projectRules.map((rule) => rule.pattern);

    it('keeps both rules when two hooks sharing a store add one each in turn', async () => {
      const store = sharedStore();
      const first = renderHook(() => useTintSettings(store));
      const second = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(second.result.current.status).toBe('ready'));

      for (const [hook, pattern] of [
        [first, 'alpha'],
        [second, 'beta'],
      ] as const) {
        await act(async () => {
          const { settings, save } = hook.result.current;
          save(settings.addRule(ProjectRule.create('exact', pattern)));
        });
      }

      expect(patterns(await store.load())).toEqual(['alpha', 'beta']);
      expect(patterns(first.result.current.settings)).toEqual(['alpha', 'beta']);
      expect(patterns(second.result.current.settings)).toEqual(['alpha', 'beta']);
    });

    it('reads storage on a notification instead of applying the value it carries', async () => {
      const { store, load, change, notify } = watchedStore();
      const { result } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('ready'));

      await change(withRule('elsewhere'));
      expect(patterns(result.current.settings)).toEqual(['elsewhere']);

      await notify(withRule('outdated'));
      expect(patterns(result.current.settings)).toEqual(['elsewhere']);
      expect(load).toHaveBeenCalledTimes(3);
    });

    it('keeps both edits when an outdated notification arrives after two saves and an edit follows at once', async () => {
      const { store, stored, notify } = watchedStore();
      const { result } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('ready'));
      const add = (pattern: string) => {
        const { settings, save } = result.current;
        save(settings.addRule(ProjectRule.create('exact', pattern)));
      };

      await act(async () => add('alpha'));
      const afterFirst = stored();
      await act(async () => add('beta'));

      await notify(afterFirst);
      await act(async () => add('gamma'));

      expect(patterns(stored())).toEqual(['alpha', 'beta', 'gamma']);
      expect(patterns(result.current.settings)).toEqual(['alpha', 'beta', 'gamma']);
    });

    it('does not read while saves are pending, and reads once they settle', async () => {
      const writes = [deferred<void>(), deferred<void>()];
      const queue = [...writes];
      const { store, load, notify } = watchedStore(() => queue.shift()!.promise);
      const { result } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('ready'));

      const latest = withRule('second');
      act(() => result.current.save(withRule('first')));
      act(() => result.current.save(latest));
      await notify(withRule('first'));
      expect(result.current.settings).toBe(latest);

      await act(async () => writes[0]!.resolve(undefined));
      expect(result.current.settings).toBe(latest);
      expect(load).toHaveBeenCalledTimes(1);

      await act(async () => writes[1]!.resolve(undefined));
      expect(load).toHaveBeenCalledTimes(2);
      expect(patterns(result.current.settings)).toEqual(['second']);
    });

    it('fails when the re-read meets an unreadable value and becomes ready again with a readable one', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const error = new StoredSettingsError({ reason: 'not-settings' }, 'broken');
      const { store, load, change, refuse } = watchedStore();
      const { result } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('ready'));

      load.mockRejectedValueOnce(error);
      await refuse(error);
      expect(result.current.status).toBe('failed');
      expect(result.current.loadError).toBe(error);
      expect(log).toHaveBeenCalledWith('[gcp-console-tint] settings change unreadable', error);

      await change(withRule('repaired'));
      expect(result.current.status).toBe('ready');
      expect(result.current.loadError).toBeUndefined();
      expect(patterns(result.current.settings)).toEqual(['repaired']);
    });

    it('stays ready on an outdated unreadable-value notification', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { store, load, refuse } = watchedStore();
      const { result } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('ready'));

      await refuse(new StoredSettingsError({ reason: 'not-settings' }, 'broken'));

      expect(load).toHaveBeenCalledTimes(2);
      expect(result.current.status).toBe('ready');
      expect(result.current.loadError).toBeUndefined();
      expect(log).not.toHaveBeenCalled();
    });

    it('ignores notifications and does not re-read after unmount', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const write = deferred<void>();
      const { store, load, change, refuse } = watchedStore(() => write.promise);
      const { result, unmount } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('ready'));
      act(() => result.current.save(withRule('edit')));
      // Skipped while the save is pending, which would call for a re-read.
      await change(withRule('skipped'));

      unmount();
      await act(async () => write.resolve(undefined));
      await change(withRule('late'));
      await refuse(new StoredSettingsError({ reason: 'not-settings' }, null));

      expect(load).toHaveBeenCalledTimes(1);
      expect(log).not.toHaveBeenCalled();
    });

    it.each(['while saves were pending', 'with no save pending'] as const)(
      'drops a re-read overtaken by a save and reads again once it settles, for a notification received %s',
      async (when) => {
        const writes = [deferred<void>(), deferred<void>()];
        const queue = [...writes];
        const overtaken = deferred<TintSettings>();
        const { store, load, notify } = watchedStore(() => queue.shift()!.promise);
        const { result } = renderHook(() => useTintSettings(store));
        await waitFor(() => expect(result.current.status).toBe('ready'));
        load.mockReturnValueOnce(overtaken.promise);

        if (when === 'while saves were pending') {
          act(() => result.current.save(withRule('first')));
          await notify(withRule('elsewhere'));
          await act(async () => writes[0]!.resolve(undefined));
        } else {
          queue.shift();
          await notify(withRule('elsewhere'));
        }
        expect(load).toHaveBeenCalledTimes(2);

        const latest = withRule('second');
        act(() => result.current.save(latest));
        await act(async () => overtaken.resolve(withRule('overtaken')));
        expect(result.current.settings).toBe(latest);

        await act(async () => writes[1]!.resolve(undefined));
        expect(load).toHaveBeenCalledTimes(3);
        expect(patterns(result.current.settings)).toEqual(['second']);
      },
    );

    it.each(['resolves', 'rejects'] as const)(
      'keeps what was read after a notification when the first load %s later',
      async (outcome) => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        const firstLoad = deferred<TintSettings>();
        const { store, load, change } = watchedStore();
        load.mockReturnValueOnce(firstLoad.promise);
        const { result } = renderHook(() => useTintSettings(store));

        await change(withRule('newer'));
        await act(async () => {
          if (outcome === 'resolves') firstLoad.resolve(withRule('older'));
          else firstLoad.reject(new Error('read failed'));
        });

        expect(result.current.status).toBe('ready');
        expect(patterns(result.current.settings)).toEqual(['newer']);
        expect(log).not.toHaveBeenCalled();
      },
    );

    it('does not stay loading when the read that overtook the first load fails', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const error = new Error('storage unavailable');
      const firstLoad = deferred<TintSettings>();
      const { store, load, change } = watchedStore();
      load.mockReturnValueOnce(firstLoad.promise).mockRejectedValueOnce(error);
      const { result } = renderHook(() => useTintSettings(store));

      await change(withRule('elsewhere'));
      await act(async () => firstLoad.resolve(noSettings()));

      expect(result.current.status).toBe('failed');
      expect(result.current.loadError).toBe(error);
      expect(log).toHaveBeenCalledWith('[gcp-console-tint] settings load failed', error);

      await change(withRule('later'));
      expect(result.current.status).toBe('ready');
      expect(patterns(result.current.settings)).toEqual(['later']);
    });

    it.each([
      ['a storage failure', new Error('storage unavailable'), 'ready', '[gcp-console-tint] settings reload failed'],
      [
        'an unreadable value',
        new StoredSettingsError({ reason: 'not-settings' }, null),
        'failed',
        '[gcp-console-tint] settings change unreadable',
      ],
    ] as const)('handles a re-read that meets %s', async (_name, error, status, message) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const write = deferred<void>();
      const { store, load, change } = watchedStore(() => write.promise);
      const { result } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('ready'));
      load.mockRejectedValue(error);

      const edit = withRule('edit');
      act(() => result.current.save(edit));
      await change(withRule('elsewhere'));
      await act(async () => write.resolve(undefined));

      expect(load).toHaveBeenCalledTimes(2);
      expect(result.current.status).toBe(status);
      expect(result.current.settings).toBe(edit);
      expect(log).toHaveBeenCalledWith(message, error);
    });
  });

  describe('loadSaved', () => {
    it.each(['resolves', 'rejects'] as const)(
      'leaves settings and status alone while the read is pending and after it %s, without holding up a later save',
      async (outcome) => {
        const initial = withRule('initial');
        const read = deferred<TintSettings>();
        const load = vi.fn<SettingsStore['load']>().mockResolvedValueOnce(initial).mockReturnValueOnce(read.promise);
        const save = vi.fn(async (_settings: TintSettings) => {});
        const store = makeStore({ load, save });
        // Every status rendered, so a brief flip to loading and back would still show up.
        const statuses: string[] = [];
        const { result } = renderHook(() => {
          const hook = useTintSettings(store);
          statuses.push(hook.status);
          return hook;
        });
        await waitFor(() => expect(result.current.status).toBe('ready'));
        const rendersBeforeRead = statuses.length;

        let pendingRead!: Promise<TintSettings>;
        act(() => {
          pendingRead = result.current.loadSaved();
        });
        await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
        const edited = withRule('edited');
        act(() => result.current.save(edited));
        // The save behind the still-unsettled read goes ahead.
        await waitFor(() => expect(save).toHaveBeenCalledWith(edited));
        expect(result.current.status).toBe('ready');
        expect(result.current.settings).toBe(edited);

        const error = new Error('read failed');
        await act(async () => {
          if (outcome === 'resolves') {
            read.resolve(initial);
            await expect(pendingRead).resolves.toBe(initial);
          } else {
            read.reject(error);
            await expect(pendingRead).rejects.toBe(error);
          }
        });
        expect(result.current.status).toBe('ready');
        expect(result.current.settings).toBe(edited);
        expect(statuses.slice(rendersBeforeRead).every((status) => status === 'ready')).toBe(true);
      },
    );

    it('resolves with what was stored when it ran, without waiting for a slow save queued after it', async () => {
      const first = withRule('first');
      let stored = first;
      const slowWrite = deferred<void>();
      // Answers with the value persisted at the moment load() runs.
      const load = vi.fn(async () => stored);
      const save = vi.fn(async (next: TintSettings) => {
        await slowWrite.promise;
        stored = next;
      });
      const store = makeStore({ load, save });
      const { result } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('ready'));

      let pendingRead!: Promise<TintSettings>;
      act(() => {
        pendingRead = result.current.loadSaved();
      });
      act(() => result.current.save(withRule('later')));
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

      await act(async () => {
        await expect(pendingRead).resolves.toBe(first);
      });
      // The later save is still in flight: the read did not wait for it.
      expect(stored).toBe(first);
      await act(async () => {
        slowWrite.resolve(undefined);
        await slowWrite.promise;
      });
    });

    it('waits for a save queued before it, even one that fails', async () => {
      const write = deferred<void>();
      const save = vi.fn((_settings: TintSettings) => write.promise);
      const load = vi.fn(async () => noSettings());
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const store = makeStore({ load, save });
      const { result } = renderHook(() => useTintSettings(store));
      await waitFor(() => expect(result.current.status).toBe('ready'));

      act(() => result.current.save(withRule('edit')));
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      let pendingRead!: Promise<TintSettings>;
      act(() => {
        pendingRead = result.current.loadSaved();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(load).toHaveBeenCalledTimes(1);

      await act(async () => {
        write.reject(new Error('write failed'));
        await pendingRead;
      });
      expect(load).toHaveBeenCalledTimes(2);
    });
  });
});
