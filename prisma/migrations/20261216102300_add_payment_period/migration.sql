ALTER TABLE `Payment`
    ADD COLUMN `periode` VARCHAR(7) NULL;

UPDATE `Payment`
SET `periode` = DATE_FORMAT(`createdAt`, '%Y-%m')
WHERE `periode` IS NULL;

ALTER TABLE `Payment`
    MODIFY `periode` VARCHAR(7) NOT NULL;

CREATE INDEX `Payment_leaseId_periode_statut_idx`
    ON `Payment`(`leaseId`, `periode`, `statut`);
