import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { MANUFACTURER_SERIAL_MAX_LENGTH } from '../serial-code';

/** Sửa serial hãng nhập sai: mã đúng và lý do (ghi vào nhật ký chiếc). */
export class CorrectSerialDto {
  @IsString()
  @IsNotEmpty({ message: 'Serial mới không được để trống' })
  @MaxLength(MANUFACTURER_SERIAL_MAX_LENGTH * 4)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\s+/g, '') : value,
  )
  serialCode: string;

  @IsString()
  @IsNotEmpty({ message: 'Cần ghi lý do sửa serial' })
  @MaxLength(200)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  reason: string;
}
