-- Nơi đã xoá mềm hiện "(đã xoá)" ở mọi chỗ lấy tên qua quan hệ; từ nay `LocationService.remove` tự gắn hậu tố.
UPDATE "locations"
SET "name" = "name" || ' (đã xoá)'
WHERE "status" = 'DELETED'
  AND "name" NOT LIKE '% (đã xoá)';
