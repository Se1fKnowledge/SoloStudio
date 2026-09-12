/**
 * Звуковые уведомления о начале и конце перерыва (БТ2.9, БТ2.10).
 *
 * Тон синтезируется через Web Audio, а не берётся из файла: не нужно тащить
 * в установщик двоичный ресурс, а приложение остаётся полностью автономным.
 * Звук — вещь необязательная, поэтому любая ошибка проглатывается: сорванное
 * воспроизведение не должно мешать работе таймера.
 */

function tone(context: AudioContext, frequency: number, startAt: number, durationMs: number): void {
  const oscillator = context.createOscillator();
  const gain = context.createGain();

  oscillator.type = 'sine';
  oscillator.frequency.value = frequency;

  // Плавные фронты вместо щелчков на старте и в конце.
  const duration = durationMs / 1000;
  gain.gain.setValueAtTime(0, startAt);
  gain.gain.linearRampToValueAtTime(0.18, startAt + 0.02);
  gain.gain.linearRampToValueAtTime(0, startAt + duration);

  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + duration + 0.05);
}

function play(frequencies: number[]): void {
  try {
    const context = new AudioContext();
    const now = context.currentTime;
    frequencies.forEach((frequency, index) => {
      tone(context, frequency, now + index * 0.22, 180);
    });
    // Контекст закрывается после последнего тона, иначе накопятся открытые.
    window.setTimeout(() => void context.close(), frequencies.length * 260 + 400);
  } catch {
    // Звук не критичен: если устройство вывода недоступно, просто молчим.
  }
}

/** Перерыв начался: две ноты вверх. */
export function playBreakStart(): void {
  play([660, 880]);
}

/** Перерыв закончился: две ноты вниз. */
export function playBreakEnd(): void {
  play([880, 660]);
}
