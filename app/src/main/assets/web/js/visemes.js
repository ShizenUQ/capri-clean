// SPDX-License-Identifier: GPL-3.0-only
const shapes = ['closed', 'small', 'round', 'wide'];

/** A separate, bounded clock following actual playback amplitude. */
export class AvatarVisemes {
  constructor() {
    this.at = -Infinity;
    this.level = 0;
    this.shape = 'closed';
  }

  sample(now, speaking, amplitude) {
    if (!speaking || !Number.isFinite(amplitude) || amplitude < 0.006) {
      this.at = -Infinity;
      this.level = 0;
      return (this.shape = 'closed');
    }
    if (now - this.at < 90) return this.shape;
    this.at = now;
    this.level = this.level * 0.25 + amplitude * 0.75;
    const previous = shapes.indexOf(this.shape);
    this.shape =
      shapes[
        this.level > (previous === 3 ? 0.055 : 0.075)
          ? 3
          : this.level > (previous === 2 ? 0.022 : 0.03)
            ? 2
            : 1
      ];
    return this.shape;
  }
}
