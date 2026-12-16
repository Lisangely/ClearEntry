ALTER TABLE `hts_auto_approvals` ADD COLUMN `rule_version` text;
CREATE INDEX `hts_auto_approvals_rule_version_idx` ON `hts_auto_approvals` (`rule_version`);
