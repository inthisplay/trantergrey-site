type Visibility = { visible(): boolean; subscribe(listener: () => void): () => void };
type Scheduler = { schedule(callback: () => void, delay: number): unknown; cancel(handle: unknown): void };
type Options<T> = {
  read(signal: AbortSignal): Promise<T>;
  ready(value: T): boolean;
  onResult(value: T): void;
  onError(error: unknown, retrying: boolean): void;
  repeat: boolean;
  visibility?: Visibility;
  scheduler?: Scheduler;
};

// One request at a time; background tabs do not consume Cloud requests. Keep
// this independent of React so cancellation and timer races can be tested.
export function watchMeetingResults<T>(options: Options<T>) {
  const visibility = options.visibility ?? {
    visible: () => document.visibilityState !== 'hidden',
    subscribe(listener: () => void) { document.addEventListener('visibilitychange', listener); return () => document.removeEventListener('visibilitychange', listener); },
  };
  const scheduler = options.scheduler ?? {
    schedule: (callback: () => void, delay: number) => setTimeout(callback, delay),
    cancel: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  };
  let stopped = false, timer: unknown, request: AbortController | null = null, failures = 0;
  let unsubscribe = () => {};
  function cancelTimer() { if (timer !== undefined) scheduler.cancel(timer); timer = undefined; }
  function stop() { stopped = true; cancelTimer(); request?.abort(); unsubscribe(); }
  async function check() {
    cancelTimer();
    if (stopped || request || !visibility.visible()) return;
    const controller = new AbortController(); request = controller;
    let delay = 15_000;
    try {
      const value = await options.read(controller.signal);
      if (stopped || controller.signal.aborted) return;
      failures = 0;
      options.onResult(value);
      if (!options.repeat || options.ready(value)) { stop(); return; }
    } catch (error) {
      if (stopped || controller.signal.aborted) return;
      const status = typeof error === 'object' && error !== null && 'status' in error ? Number(error.status) : 0;
      const retrying = options.repeat && ![400, 401, 403, 404].includes(status);
      options.onError(error, retrying);
      if (!retrying) { stop(); return; }
      delay = status === 429 ? 60_000 : Math.min(60_000, 15_000 * 2 ** ++failures);
    } finally {
      if (request === controller) request = null;
      if (!stopped && visibility.visible()) timer = scheduler.schedule(() => void check(), controller.signal.aborted ? 0 : delay);
    }
  }
  unsubscribe = visibility.subscribe(() => {
    cancelTimer();
    if (!visibility.visible()) request?.abort();
    else if (!request) void check();
  });
  void check();
  return stop;
}
