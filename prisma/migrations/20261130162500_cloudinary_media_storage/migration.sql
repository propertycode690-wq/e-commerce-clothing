-- AlterTable: product_images
ALTER TABLE `product_images`
  ADD COLUMN `public_id` VARCHAR(255) NULL,
  ADD COLUMN `storage_provider` VARCHAR(30) NULL;

-- AlterTable: store_settings
ALTER TABLE `store_settings`
  ADD COLUMN `cloudinary_enabled` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `cloudinary_cloud_name` VARCHAR(120) NULL,
  ADD COLUMN `cloudinary_api_key` VARCHAR(120) NULL,
  ADD COLUMN `cloudinary_api_secret_encrypted` TEXT NULL,
  ADD COLUMN `cloudinary_folder` VARCHAR(120) NULL DEFAULT 'laprimora',
  ADD COLUMN `cloudinary_last_tested_at` DATETIME(3) NULL,
  ADD COLUMN `cloudinary_last_test_ok` BOOLEAN NULL,
  ADD COLUMN `cloudinary_last_error` VARCHAR(255) NULL;
