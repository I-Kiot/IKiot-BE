import type { JwtService } from '@nestjs/jwt';
import type { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from './realtime.gateway';

function setup() {
  const emit = jest.fn();
  const except = jest.fn(() => ({ emit }));
  const to = jest.fn(() => ({ emit, except }));
  const gateway = new RealtimeGateway({} as JwtService, {} as PrismaService);
  Object.assign(gateway, { server: { to } });
  return { gateway, to, emit, except };
}

describe('RealtimeGateway.emitToRoomExcept', () => {
  it('excludes the socket only when an id is given', () => {
    const { gateway, to, except, emit } = setup();
    gateway.emitToRoomExcept('tenant:T1', 'abc', 'entity:changed', { a: 1 });
    expect(to).toHaveBeenCalledWith('tenant:T1');
    expect(except).toHaveBeenCalledWith('abc');
    expect(emit).toHaveBeenCalledWith('entity:changed', { a: 1 });
  });

  it('emits to the whole room when there is nothing to exclude', () => {
    const { gateway, except, emit } = setup();
    gateway.emitToRoomExcept('tenant:T1', null, 'entity:changed', { a: 1 });
    expect(except).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith('entity:changed', { a: 1 });
  });

  it('does not touch emitToRoom', () => {
    const { gateway, except, emit } = setup();
    gateway.emitToRoom('tenant:T1', 'order:paid', { b: 2 });
    expect(except).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith('order:paid', { b: 2 });
  });
});

describe('RealtimeGateway.handleConnection', () => {
  function connect(payload: Record<string, unknown>) {
    const jwt = { verify: jest.fn(() => payload) } as unknown as JwtService;
    const prisma = {
      user: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            id: 'U1',
            tenantId: 'T1',
            systemRole: 'TENANT_OWNER',
            status: 'ACTIVE',
          }),
        ),
      },
    } as unknown as PrismaService;
    const gateway = new RealtimeGateway(jwt, prisma);
    const client = {
      handshake: { auth: { token: 'tok' }, headers: {} },
      join: jest.fn(() => Promise.resolve()),
      disconnect: jest.fn(),
    };
    return { gateway, client };
  }

  afterEach(() => jest.useRealTimers());

  it.each(['otp_challenge', 'password_reset', 'refresh'])(
    'refuses a %s token and joins no room',
    async (type) => {
      const { gateway, client } = connect({ sub: 'U1', type });
      await gateway.handleConnection(client as never);
      expect(client.join).not.toHaveBeenCalled();
      expect(client.disconnect).toHaveBeenCalledWith(true);
    },
  );

  it('accepts an access token and disconnects when it expires', async () => {
    jest.useFakeTimers();
    const exp = Math.floor(Date.now() / 1000) + 60;
    const { gateway, client } = connect({ sub: 'U1', exp });
    await gateway.handleConnection(client as never);
    expect(client.join).toHaveBeenCalledWith('tenant:T1');
    expect(client.disconnect).not.toHaveBeenCalled();
    jest.advanceTimersByTime(61_000);
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('clears the expiry timer on disconnect', async () => {
    jest.useFakeTimers();
    const exp = Math.floor(Date.now() / 1000) + 60;
    const { gateway, client } = connect({ sub: 'U1', exp });
    await gateway.handleConnection(client as never);
    gateway.handleDisconnect(client as never);
    jest.advanceTimersByTime(61_000);
    expect(client.disconnect).not.toHaveBeenCalled();
  });
});
