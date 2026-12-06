import { Injectable } from '@nestjs/common';
import type { PreviewScenario } from './admin-preview.types';

/**
 * Scenarios of every module. Only provided while the dashboard is enabled;
 * modules inject it with @Optional() and skip registering otherwise.
 */
@Injectable()
export class AdminPreviewRegistry {
  private readonly scenarios = new Map<string, PreviewScenario>();

  register(...scenarios: PreviewScenario[]): void {
    for (const s of scenarios) {
      if (this.scenarios.has(s.id)) {
        throw new Error(`Duplicate preview scenario: ${s.id}`);
      }
      this.scenarios.set(s.id, s);
    }
  }

  get(id: string): PreviewScenario | undefined {
    return this.scenarios.get(id);
  }

  list(): PreviewScenario[] {
    return [...this.scenarios.values()];
  }
}
