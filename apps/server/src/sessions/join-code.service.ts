import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomInt } from 'crypto';
import type { AppConfig } from '../config/configuration';
import { JOIN_CODE_ALPHABET } from '../common/utils/alphabet';
import { PrismaService } from '../persistence/prisma.service';

@Injectable()
export class JoinCodeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  /**
   * Allocates a code unused as either an edit code or a view code.
   * Pass `exclude` to also avoid codes chosen in the same request (e.g. edit vs view).
   */
  async generateUnique(exclude: Iterable<string> = []): Promise<string> {
    const length = this.config.get('joinCodeLength', { infer: true });
    const blocked = new Set(
      [...exclude].map((code) => code.trim().toUpperCase()).filter(Boolean),
    );

    for (let attempt = 0; attempt < 40; attempt++) {
      const code = this.randomCode(length);
      if (blocked.has(code)) {
        continue;
      }
      const taken = await this.prisma.session.findFirst({
        where: { OR: [{ code }, { viewCode: code }] },
        select: { code: true },
      });
      if (!taken) {
        return code;
      }
    }

    throw new Error('Unable to allocate a unique session code');
  }

  private randomCode(length: number): string {
    let code = '';
    for (let i = 0; i < length; i++) {
      code += JOIN_CODE_ALPHABET[randomInt(JOIN_CODE_ALPHABET.length)];
    }
    return code;
  }
}
