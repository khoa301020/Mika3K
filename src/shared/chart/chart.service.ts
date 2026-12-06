import { Injectable } from '@nestjs/common';

/** Builds a QuickChart image URL (https://quickchart.io/documentation/). */
@Injectable()
export class ChartService {
  create(config: any, width = 800, height = 400): string {
    const params = new URLSearchParams({
      c: JSON.stringify(config),
      w: String(width),
      h: String(height),
      bkg: 'transparent',
      f: 'png',
    });
    return `https://quickchart.io/chart?${params.toString()}`;
  }
}
