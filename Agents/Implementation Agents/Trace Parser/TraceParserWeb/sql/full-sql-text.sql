-- Optional upgrade: store full dimension text (issue #571).
-- Widens dbo.QueryStatements.Statement, dbo.MethodNames.Name, dbo.QueryTables.TableNames
-- and dbo.Messages.MessageText to nvarchar(max), preserving each column's nullability.
-- The web importer detects each wider column (COL_LENGTH) and stops truncating that
-- column at its old limit (4,000 / 500 / 1,000 / 4,000 characters); columns that have
-- not been widened keep their old limit, so imports never fail on truncation. Rows
-- imported earlier keep their truncated text until the same value is imported again,
-- which repairs the stored text in place. Safe to run again, including on a database
-- where an earlier version of this script already widened Statement. No GO.
SET NOCOUNT ON;
SET XACT_ABORT ON;
IF @@TRANCOUNT<>0 THROW 51300,'Run the full SQL text upgrade outside a transaction.',1;
DECLARE @cols TABLE
(
    TableName sysname NOT NULL,
    ColumnName sysname NOT NULL,
    Done bit NOT NULL DEFAULT 0,
    PRIMARY KEY (TableName, ColumnName)
);
INSERT INTO @cols (TableName, ColumnName) VALUES
    ('QueryStatements', 'Statement'),
    ('MethodNames', 'Name'),
    ('QueryTables', 'TableNames'),
    ('Messages', 'MessageText');
DECLARE @table sysname, @column sysname, @object int, @col int;
DECLARE @null nvarchar(8), @sql nvarchar(max), @msg nvarchar(2048);

-- Validate every column before changing anything, so a problem on one column
-- does not leave the others half-upgraded.
WHILE EXISTS (SELECT 1 FROM @cols WHERE Done=0)
BEGIN
    SELECT TOP 1 @table=TableName, @column=ColumnName
    FROM @cols WHERE Done=0 ORDER BY TableName, ColumnName;
    UPDATE @cols SET Done=1 WHERE TableName=@table AND ColumnName=@column;
    SET @object=OBJECT_ID(N'dbo.'+@table);
    IF @object IS NULL
    BEGIN
        SET @msg=N'Install the Trace Parser schema first: dbo.'+@table+N' was not found.';
        THROW 51300, @msg, 1;
    END;
    IF COL_LENGTH(N'dbo.'+@table, @column) IS NULL
    BEGIN
        SET @msg=N'dbo.'+@table+N'.'+@column+N' was not found.';
        THROW 51300, @msg, 1;
    END;
    SET @col=(SELECT column_id FROM sys.columns WHERE object_id=@object AND name=@column);
    IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id=@object
        AND column_id=@col AND TYPE_NAME(user_type_id)='nvarchar' AND is_computed=0)
    BEGIN
        SET @msg=N'Unsupported dbo.'+@table+N'.'+@column+N' column type.';
        THROW 51300, @msg, 1;
    END;
    IF COL_LENGTH(N'dbo.'+@table, @column)<>-1
    BEGIN
        IF EXISTS (SELECT 1 FROM sys.index_columns WHERE object_id=@object AND column_id=@col)
        BEGIN
            SET @msg=N'An index uses dbo.'+@table+N'.'+@column+N'. Review it before widening the column.';
            THROW 51300, @msg, 1;
        END;
        IF EXISTS (SELECT 1 FROM sys.stats_columns sc JOIN sys.stats s
            ON s.object_id=sc.object_id AND s.stats_id=sc.stats_id
            WHERE sc.object_id=@object AND sc.column_id=@col AND s.auto_created=0 AND s.user_created=1)
        BEGIN
            SET @msg=N'User statistics use dbo.'+@table+N'.'+@column+N'. Review them before widening the column.';
            THROW 51300, @msg, 1;
        END;
        IF EXISTS (SELECT 1 FROM sys.sql_expression_dependencies d JOIN sys.sql_modules m
            ON m.object_id=d.referencing_id
            WHERE d.referenced_id=@object AND m.is_schema_bound=1)
        BEGIN
            SET @msg=N'A schema-bound object references dbo.'+@table+N'. Review it before widening the column.';
            THROW 51300, @msg, 1;
        END;
    END;
END;

UPDATE @cols SET Done=0;
BEGIN TRY
BEGIN TRAN;
    WHILE EXISTS (SELECT 1 FROM @cols WHERE Done=0)
    BEGIN
        SELECT TOP 1 @table=TableName, @column=ColumnName
        FROM @cols WHERE Done=0 ORDER BY TableName, ColumnName;
        UPDATE @cols SET Done=1 WHERE TableName=@table AND ColumnName=@column;
        IF COL_LENGTH(N'dbo.'+@table, @column)=-1
        BEGIN
            PRINT N'dbo.'+@table+N'.'+@column+N' already stores full text.';
            CONTINUE;
        END;
        SET @object=OBJECT_ID(N'dbo.'+@table);
        SET @col=(SELECT column_id FROM sys.columns WHERE object_id=@object AND name=@column);
        SET @null=CASE WHEN (SELECT is_nullable FROM sys.columns
            WHERE object_id=@object AND column_id=@col)=1 THEN N'NULL' ELSE N'NOT NULL' END;
        -- Auto-created statistics would block ALTER COLUMN; SQL Server recreates them on demand.
        SET @sql=NULL;
        SELECT @sql=STRING_AGG(CONVERT(nvarchar(max),
            N'DROP STATISTICS dbo.'+QUOTENAME(@table)+N'.'+QUOTENAME(s.name)), N';')
        FROM sys.stats s JOIN sys.stats_columns sc
            ON sc.object_id=s.object_id AND sc.stats_id=s.stats_id
        WHERE s.object_id=@object AND sc.column_id=@col AND s.auto_created=1;
        IF @sql IS NOT NULL EXEC sys.sp_executesql @sql;
        SET @sql=N'ALTER TABLE dbo.'+QUOTENAME(@table)
            +N' ALTER COLUMN '+QUOTENAME(@column)+N' nvarchar(max) '+@null+N';';
        EXEC sys.sp_executesql @sql;
        IF COL_LENGTH(N'dbo.'+@table, @column)<>-1
        BEGIN
            SET @msg=N'dbo.'+@table+N'.'+@column+N' was not widened.';
            THROW 51300, @msg, 1;
        END;
        PRINT N'dbo.'+@table+N'.'+@column+N' now stores full text.';
    END;
COMMIT;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT>0 ROLLBACK;
    THROW;
END CATCH;
