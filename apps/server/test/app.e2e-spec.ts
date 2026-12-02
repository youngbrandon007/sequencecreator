import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { SessionResponseDto } from '../src/sessions/dto/session-response.dto';
import { createTestApp } from './utils/app';

describe('SessionsController (e2e)', () => {
  let app: NestExpressApplication;

  beforeEach(async () => {
    app = await createTestApp();
  });

  afterEach(async () => {
    await app.close();
  });

  it('creates, fetches, and deletes a session', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/sessions')
      .send({ title: 'Test show' })
      .expect(201);
    const session = created.body as SessionResponseDto;

    expect(session.code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
    expect(session.title).toBe('Test show');

    await request(app.getHttpServer())
      .get(`/api/sessions/${session.code}`)
      .expect(200)
      .expect((res) => {
        expect((res.body as SessionResponseDto).code).toBe(session.code);
      });

    await request(app.getHttpServer())
      .delete(`/api/sessions/${session.code}`)
      .expect(204);

    await request(app.getHttpServer())
      .get(`/api/sessions/${session.code}`)
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/sessions/${session.code}`)
      .expect(404);
  });

  it('health returns ok with room stats', async () => {
    await request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect({ status: 'ok', rooms: 0, connections: 0 });
  });
});
