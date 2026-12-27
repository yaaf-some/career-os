/** Resolve only a verified listen message from the workerd control pipe; malformed data rejects. */
export function readControlPort(child, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const pipe = child.stdio[3];
    let buffer = '';
    let settled = false;
    const settle = (error, port) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      pipe.off('data', data);
      pipe.off('end', end);
      child.off('exit', exit);
      // Keep error listeners until the owned child is reaped; later pipe errors must not crash the runner.
      if (error) reject(error);
      else resolve(port);
    };
    const timer = setTimeout(() => settle(Error('workerd control timeout')), timeoutMs);
    const exit = (code, signal) => settle(Error(`workerd exited ${code} ${signal}`));
    const end = () => settle(Error('workerd control ended before listen'));
    const fail = (error) => settle(error);
    function data(chunk) {
      if (settled) return;
      try {
        buffer += String(chunk);
        if (buffer.length > 64 * 1024) throw Error('workerd control receipt too large');
        for (let newline = buffer.indexOf('\n'); newline >= 0; newline = buffer.indexOf('\n')) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          const message = JSON.parse(line);
          if (!message || typeof message !== 'object' || typeof message.event !== 'string')
            throw Error('invalid workerd control event');
          if (message.event === 'listen' && message.socket === 'http') {
            const port = typeof message.port === 'number' ? message.port : message.port?.port;
            if (!Number.isInteger(port) || port <= 0 || port > 65535)
              throw Error('invalid workerd control port');
            settle(null, port);
            return;
          }
        }
      } catch (error) {
        settle(Error('malformed workerd control receipt', { cause: error }));
      }
    }
    child.once('error', fail);
    child.once('exit', exit);
    pipe.on('error', fail);
    pipe.on('end', end);
    pipe.on('data', data);
  });
}
