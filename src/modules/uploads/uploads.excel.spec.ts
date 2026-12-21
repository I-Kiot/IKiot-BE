import {
  BadRequestException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import { UploadService } from './uploads.service';

jest.mock('cloudinary', () => ({
  v2: { config: jest.fn(), uploader: { upload_stream: jest.fn() } },
}));

// Sheet Excel "Uploads" - UTC001-UTC008.
describe('Excel sheet Uploads', () => {
  const saved = { ...process.env };
  let service: UploadService;

  const file = (name: string, mimetype: string, size: number) =>
    ({
      originalname: name,
      mimetype,
      size,
      buffer: Buffer.from('x'),
    }) as never;

  const configure = () => {
    process.env.CLOUDINARY_CLOUD_NAME = 'cloud';
    process.env.CLOUDINARY_API_KEY = 'key';
    process.env.CLOUDINARY_API_SECRET = 'secret';
  };
  const uploadReturns = (error: Error | null, url = 'https://cdn/x.jpg') =>
    (cloudinary.uploader.upload_stream as jest.Mock).mockImplementation(
      (_opts: unknown, cb: (e: Error | null, r?: unknown) => void) => ({
        end: () => cb(error, error ? undefined : { secure_url: url }),
      }),
    );
  const body = async (run: Promise<unknown>) => {
    try {
      await run;
    } catch (error) {
      return {
        type: (error as Error).constructor,
        message: (
          (error as BadRequestException).getResponse() as { message: string }
        ).message,
      };
    }
    throw new Error('expected rejection');
  };

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
    service = new UploadService();
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it('UTC001: no file is refused', async () => {
    const res = await body(service.upload(undefined));
    expect(res.type).toBe(BadRequestException);
    expect(res.message).toBe('No file was selected for upload');
  });

  it('UTC002: a PDF is refused', async () => {
    const res = await body(
      service.upload(file('bao-gia.pdf', 'application/pdf', 200000)),
    );
    expect(res.message).toBe(
      'Unsupported format. Accepted: jpg, jpeg, png, webp, gif',
    );
  });

  it('UTC003: a 2MB jpeg passes the format and size checks', async () => {
    configure();
    uploadReturns(null);
    await expect(
      service.upload(file('san-pham-01.jpg', 'image/jpeg', 2097152)),
    ).resolves.toEqual({ url: 'https://cdn/x.jpg' });
  });

  it('UTC004: one byte over 5MB is refused', async () => {
    const res = await body(
      service.upload(file('anh-lon.png', 'image/png', 5242881)),
    );
    expect(res.message).toBe('The file exceeds the 5MB limit');
  });

  it('UTC005: exactly 5MB is not counted as too large', async () => {
    configure();
    uploadReturns(null);
    await expect(
      service.upload(file('anh-vua-khit.png', 'image/png', 5242880)),
    ).resolves.toEqual({ url: 'https://cdn/x.jpg' });
  });

  it('UTC006: without Cloudinary configuration the upload is a server error', async () => {
    const res = await body(
      service.upload(file('logo.png', 'image/png', 102400)),
    );
    expect(res.type).toBe(InternalServerErrorException);
    expect(res.message).toBe('Image storage is not configured on this server');
  });

  it('UTC007: a failing Cloudinary call is reported as a failed upload', async () => {
    configure();
    uploadReturns(new Error('network'));
    const logged = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const res = await body(
      service.upload(file('san-pham-02.webp', 'image/webp', 307200)),
    );
    expect(res.type).toBe(InternalServerErrorException);
    expect(res.message).toBe('The upload failed');
    logged.mockRestore();
  });

  it('UTC008: a successful upload returns the https url', async () => {
    configure();
    uploadReturns(null, 'https://res.cloudinary.com/demo/san-pham-03.jpg');
    await expect(
      service.upload(file('san-pham-03.jpg', 'image/jpeg', 409600)),
    ).resolves.toEqual({
      url: 'https://res.cloudinary.com/demo/san-pham-03.jpg',
    });
  });
});
