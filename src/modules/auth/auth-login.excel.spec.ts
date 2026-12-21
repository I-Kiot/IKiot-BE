import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service';

// Sheet Excel "Auth" - login (UTC001-UTC007).
const SECRET = 'test-secret';
const saved: Record<string, string | undefined> = {};
const KEYS = ['ACCESS_TOKEN_SECRET', 'REFRESH_TOKEN_SECRET', 'JWT_SECRET'];
beforeAll(() => {
  KEYS.forEach((k) => (saved[k] = process.env[k]));
  delete process.env.REFRESH_TOKEN_SECRET;
  delete process.env.JWT_SECRET;
  process.env.ACCESS_TOKEN_SECRET = SECRET;
});
afterAll(() => {
  KEYS.forEach((k) => {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  });
});

describe('Excel sheet Auth - login', () => {
  let prisma: any;
  let service: AuthService;
  const hash = bcrypt.hashSync('Abc@12345', 4);
  const account = (over: Record<string, unknown> = {}) => ({
    id: 'U1',
    tenantId: 'T1',
    phoneNumber: '0912345678',
    email: 'anna@mail.com',
    password: hash,
    status: 'ACTIVE',
    systemRole: 'TENANT_OWNER',
    emailVerifiedAt: new Date('2026-01-01'),
    profileFirstName: 'A',
    profileLastName: 'N',
    ...over,
  });
  const login = (phoneNumber: string, password = 'Abc@12345') =>
    service.login({ phoneNumber, password } as never);

  beforeEach(() => {
    prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const refreshTokens = {
      issue: jest.fn().mockResolvedValue('refresh-token'),
    };
    service = new AuthService(
      prisma,
      new JwtService({ secret: SECRET }),
      {} as never,
      {} as never,
      refreshTokens as never,
    );
  });

  const rejected = async (run: Promise<unknown>) => {
    await expect(run).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(run).rejects.toMatchObject({
      response: { message: 'Invalid phone number, email or password' },
    });
  };

  it('UTC001: an unknown phone number is rejected', async () => {
    await rejected(login('0987000001'));
  });

  it('UTC002: an account without a password is rejected', async () => {
    prisma.user.findFirst.mockResolvedValue(account({ password: null }));
    await rejected(login('0912345678'));
  });

  it.each([
    ['UTC003', 'SUSPENDED', '0912345679'],
    ['UTC004', 'INACTIVE', '0912345680'],
    ['UTC005', 'DELETED', '0912345681'],
  ])('UTC%s: a %s account cannot sign in', async (_id, status, phone) => {
    prisma.user.findFirst.mockResolvedValue(account({ status }));
    await rejected(login(phone));
  });

  it('UTC006: a wrong password is rejected with the same message', async () => {
    prisma.user.findFirst.mockResolvedValue(account());
    await rejected(login('0912345678', 'SaiMatKhau999'));
  });

  it('UTC007: valid credentials open a session', async () => {
    prisma.user.findFirst.mockResolvedValue(account());
    const res: any = await login('0912345678');
    expect(res.accessToken).toEqual(expect.any(String));
    expect(res.refreshToken).toBe('refresh-token');
    expect(prisma.user.update).toHaveBeenCalledTimes(1);
  });
});
