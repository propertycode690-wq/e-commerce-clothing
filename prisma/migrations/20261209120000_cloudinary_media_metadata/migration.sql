-- AlterTable: product_images (additive metadata + lookup index)
ALTER TABLE `product_images`
    ADD COLUMN `format` VARCHAR(30) NULL;

-- CreateIndex
CREATE INDEX `product_images_public_id_idx` ON `product_images`(`public_id`);

-- AlterTable: categories
ALTER TABLE `categories`
    ADD COLUMN `image_public_id` VARCHAR(255) NULL,
    ADD COLUMN `image_storage_provider` VARCHAR(30) NULL;

-- AlterTable: brands
ALTER TABLE `brands`
    ADD COLUMN `logo_public_id` VARCHAR(255) NULL,
    ADD COLUMN `logo_storage_provider` VARCHAR(30) NULL;

-- AlterTable: collections
ALTER TABLE `collections`
    ADD COLUMN `banner_public_id` VARCHAR(255) NULL,
    ADD COLUMN `banner_storage_provider` VARCHAR(30) NULL;

-- AlterTable: campaigns
ALTER TABLE `campaigns`
    ADD COLUMN `banner_public_id` VARCHAR(255) NULL,
    ADD COLUMN `banner_storage_provider` VARCHAR(30) NULL;

-- AlterTable: store_settings
ALTER TABLE `store_settings`
    ADD COLUMN `logo_public_id` VARCHAR(255) NULL,
    ADD COLUMN `logo_storage_provider` VARCHAR(30) NULL,
    ADD COLUMN `favicon_public_id` VARCHAR(255) NULL,
    ADD COLUMN `favicon_storage_provider` VARCHAR(30) NULL;

-- CreateTable: media_cleanup_tasks
CREATE TABLE `media_cleanup_tasks` (
    `id` CHAR(36) NOT NULL,
    `public_id` VARCHAR(255) NOT NULL,
    `url` TEXT NULL,
    `storage_provider` VARCHAR(30) NOT NULL DEFAULT 'cloudinary',
    `resource_type` VARCHAR(30) NOT NULL DEFAULT 'image',
    `entity_type` VARCHAR(60) NULL,
    `entity_id` CHAR(36) NULL,
    `status` ENUM('Pending', 'Completed', 'Failed', 'Skipped_Shared') NOT NULL DEFAULT 'Pending',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `last_error` TEXT NULL,
    `next_retry_at` DATETIME(3) NULL,
    `completed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `media_cleanup_tasks_status_next_retry_at_idx`(`status`, `next_retry_at`),
    INDEX `media_cleanup_tasks_public_id_idx`(`public_id`),
    INDEX `media_cleanup_tasks_entity_type_entity_id_idx`(`entity_type`, `entity_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
