CREATE TABLE `delhivery_pickup_request` (
    `id` VARCHAR(191) NOT NULL,
    `warehouseId` VARCHAR(191) NOT NULL,
    `pickupDate` VARCHAR(191) NOT NULL,
    `pickupTime` VARCHAR(191) NOT NULL,
    `expectedPackageCount` INTEGER NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'creating',
    `providerResponse` JSON NOT NULL DEFAULT ('{}'),
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    UNIQUE INDEX `delhivery_pickup_request_warehouseId_pickupDate_key`(`warehouseId`, `pickupDate`),
    INDEX `delhivery_pickup_request_warehouseId_idx`(`warehouseId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `delhivery_pickup_request`
    ADD CONSTRAINT `delhivery_pickup_request_warehouseId_fkey`
    FOREIGN KEY (`warehouseId`) REFERENCES `delhivery_warehouse`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;
