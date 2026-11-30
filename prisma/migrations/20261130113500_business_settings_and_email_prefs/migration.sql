-- AlterTable
ALTER TABLE `store_settings`
  ADD COLUMN `website_name` VARCHAR(120) NULL DEFAULT 'La Primorà',
  ADD COLUMN `business_description` TEXT NULL,
  ADD COLUMN `favicon_url` TEXT NULL,
  ADD COLUMN `official_email` VARCHAR(255) NULL DEFAULT 'laprimoraclothing@gmail.com',
  ADD COLUMN `alternate_phone` VARCHAR(30) NULL,
  ADD COLUMN `whatsapp_number` VARCHAR(30) NULL,
  ADD COLUMN `support_info` TEXT NULL,
  ADD COLUMN `country` VARCHAR(80) NULL DEFAULT 'India',
  ADD COLUMN `state` VARCHAR(80) NULL,
  ADD COLUMN `city` VARCHAR(80) NULL,
  ADD COLUMN `postal_code` VARCHAR(20) NULL,
  ADD COLUMN `announcement_text` VARCHAR(255) NULL,
  ADD COLUMN `maintenance_message` VARCHAR(255) NULL,
  ADD COLUMN `footer_description` TEXT NULL,
  ADD COLUMN `copyright_text` VARCHAR(255) NULL,
  ADD COLUMN `useful_links` JSON NULL,
  ADD COLUMN `email_preferences` JSON NULL;

-- Replace unprovided placeholder contact/domain defaults while preserving customized data
UPDATE `store_settings`
SET
  `website_name` = COALESCE(`website_name`, `store_name`),
  `store_url` = CASE
    WHEN `store_url` IS NULL OR `store_url` = 'https://laprimora.com' THEN 'https://laprimora.in'
    ELSE `store_url`
  END,
  `official_email` = COALESCE(`official_email`, 'laprimoraclothing@gmail.com'),
  `support_email` = CASE
    WHEN `support_email` = 'concierge@laprimora.com' THEN 'laprimoraclothing@gmail.com'
    ELSE `support_email`
  END,
  `support_phone` = CASE
    WHEN `support_phone` = '+91 98765 43210' THEN NULL
    ELSE `support_phone`
  END,
  `address` = CASE
    WHEN `address` = 'Kala Ghoda Atelier, Fort, Mumbai 400001' THEN NULL
    ELSE `address`
  END,
  `country` = COALESCE(`country`, 'India');
