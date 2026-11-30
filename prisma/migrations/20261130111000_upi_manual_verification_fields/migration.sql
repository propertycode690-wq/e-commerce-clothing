-- AlterTable
ALTER TABLE `payments`
  ADD COLUMN `submitted_by_user_id` CHAR(36) NULL,
  ADD COLUMN `submitted_reference` VARCHAR(80) NULL,
  ADD COLUMN `submitted_upi_app` VARCHAR(40) NULL,
  ADD COLUMN `submitted_at` DATETIME(3) NULL,
  ADD COLUMN `verified_by_user_id` CHAR(36) NULL,
  ADD COLUMN `verified_at` DATETIME(3) NULL,
  ADD COLUMN `verification_note` VARCHAR(255) NULL;

-- CreateIndex
CREATE INDEX `payments_submitted_reference_idx` ON `payments`(`submitted_reference`);

-- CreateIndex
CREATE INDEX `payments_verified_by_user_id_idx` ON `payments`(`verified_by_user_id`);

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_submitted_by_user_id_fkey` FOREIGN KEY (`submitted_by_user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `payments` ADD CONSTRAINT `payments_verified_by_user_id_fkey` FOREIGN KEY (`verified_by_user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
