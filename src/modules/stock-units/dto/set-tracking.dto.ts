import { IsIn } from 'class-validator';
import { TrackingMode } from '../../../common/constants/stock-unit';

/** Body bật / tắt theo dõi từng chiếc của một SKU. */
export class SetTrackingDto {
  @IsIn(Object.values(TrackingMode), {
    message: `mode phải là ${Object.values(TrackingMode).join(' hoặc ')}`,
  })
  mode: TrackingMode;
}
