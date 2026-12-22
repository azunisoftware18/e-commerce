CREATE TABLE `delhivery_shipment` (
    `id` VARCHAR(191) NOT NULL,
    `orderId` VARCHAR(191) NOT NULL,
    `warehouseId` VARCHAR(191) NOT NULL,
    `waybill` VARCHAR(191) NOT NULL,
    `weightGrams` INTEGER NOT NULL,
    `lengthCm` DOUBLE NULL,
    `breadthCm` DOUBLE NULL,
    `heightCm` DOUBLE NULL,
    `shippingMode` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'manifesting',
    `providerResponse` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `delhivery_shipment_orderId_key`(`orderId`),
    UNIQUE INDEX `delhivery_shipment_waybill_key`(`waybill`),
    INDEX `delhivery_shipment_warehouseId_idx`(`warehouseId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `delhivery_shipment`
    ADD CONSTRAINT `delhivery_shipment_orderId_fkey`
    FOREIGN KEY (`orderId`) REFERENCES `order`(`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `delhivery_shipment`
    ADD CONSTRAINT `delhivery_shipment_warehouseId_fkey`
    FOREIGN KEY (`warehouseId`) REFERENCES `delhivery_warehouse`(`id`)
    ON DELETE RESTRICT ON UPDATE CASCADE;
