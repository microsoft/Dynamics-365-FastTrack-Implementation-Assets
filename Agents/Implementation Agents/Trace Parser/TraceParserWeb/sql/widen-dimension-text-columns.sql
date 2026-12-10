-- Fix for #571: dimension text was silently truncated to 4,000 characters
-- (1,000 for QueryTables, 500 for MethodNames) during import, hiding query
-- differences. The importer now stores full text (NVARCHAR(MAX)), so widen
-- the destination columns. Existing rows are NOT rewritten here: the next
-- import heals truncated rows in BulkUpsertHashDim (hash is computed on the
-- full text, so a stored strict prefix of the incoming text is the same
-- statement). Run once, while imports are quiescent.
SET XACT_ABORT ON;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID('dbo.QueryStatements') AND name = 'Statement' AND max_length <> -1)
    ALTER TABLE dbo.QueryStatements ALTER COLUMN Statement nvarchar(max) NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID('dbo.Messages') AND name = 'MessageText' AND max_length <> -1)
    ALTER TABLE dbo.Messages ALTER COLUMN MessageText nvarchar(max) NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID('dbo.QueryTables') AND name = 'TableNames' AND max_length <> -1)
    ALTER TABLE dbo.QueryTables ALTER COLUMN TableNames nvarchar(max) NULL;
GO
IF EXISTS (SELECT 1 FROM sys.columns
           WHERE object_id = OBJECT_ID('dbo.MethodNames') AND name = 'Name' AND max_length <> -1)
    ALTER TABLE dbo.MethodNames ALTER COLUMN Name nvarchar(max) NULL;
GO
