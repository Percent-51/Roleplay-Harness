/** A returned original lease retains its exact failed cleanup, not a new
 * admission or media writer. Explicit close retries that same native tail. */
export function createFigureImagePreview({lease,release,retry}) {
  return async input => {
    const issued = await lease(input);
    let failed = false, done = false, running;
    return {
      url: issued.url,
      release() {
        if (done) return Promise.resolve();
        if (running) return running;
        const task = Promise.resolve().then(() => failed ? retry(issued.ticket) : release(issued.ticket))
          .then(value => { done = true; return value; }, error => { failed = true; throw error; });
        running = task;
        void task.then(() => { running = null; }, () => { running = null; });
        return task;
      }
    };
  };
}
