CREATE TABLE `delhivery_ndr_action` (
    `id` VARCHAR(191) NOT NULL,
    `waybill` VARCHAR(191) NOT NULL,
    `action` VARCHAR(191) NOT NULL,
    `requestId` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'submitted',
    `providerResponse` JSON NOT NULL DEFAULT ('{}'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    INDEX `delhivery_ndr_action_waybill_idx`(`waybill`),
    INDEX `delhivery_ndr_action_requestId_idx`(`requestId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
