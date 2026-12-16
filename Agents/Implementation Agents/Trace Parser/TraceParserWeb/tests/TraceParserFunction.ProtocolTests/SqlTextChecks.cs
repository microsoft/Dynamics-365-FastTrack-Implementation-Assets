using System.Data;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Logging.Abstractions;
using TraceParserFunction;

// Issue #571: full dimension text. Runs last because the column widening persists in the fixture.
public static class SqlTextChecks
{
    static int checks;
    static string databaseString = "";

    // Table, text column, legacy COL_LENGTH in bytes (nvarchar: 2 bytes per character).
    static readonly (string Table, string Column, long LegacyBytes)[] Columns =
    [
        ("QueryStatements", "Statement", 8000),
        ("MethodNames", "Name", 1000),
        ("QueryTables", "TableNames", 2000),
        ("Messages", "MessageText", 8000),
    ];

    public static async Task<int> RunAsync(string connectionString)
    {
        checks = 0;
        databaseString = connectionString;

        await using (var c = await Open())
        {
            foreach (var (table, column, legacyBytes) in Columns)
            {
                Check(await MaxLength(c, table, column) == legacyBytes,
                    $"fixture {table}.{column} starts at its legacy width");
                Check(!Importer().ColumnSupportsFullText(c, table, column),
                    $"importer detects legacy {table}.{column} width");
            }
            Check(!Importer().QueryStatementsSupportFullText(c), "importer detects legacy 4000-char column");
        }
        var nullable = new Dictionary<string, bool>();
        foreach (var (table, column, _) in Columns)
            nullable[table + "." + column] = await Nullable(table, column);

        // Legacy widths: every dimension value is truncated to its column's old limit,
        // through both the bulk dimension path and the direct Ensure* path, and the
        // import still succeeds instead of failing on a truncation error.
        var legacy = Statement('A', 5000);
        var legacyMixed = MixedStatement('L', 5000);
        var legacyMethod = "LegacyMethod." + new string('M', 700);
        var legacyTables = new string('T', 1500);
        var legacyMessage = new string('G', 5000);
        await Import("legacy", [legacy, legacyMixed], dims =>
        {
            dims.EnsureMethodName(legacyMethod, dims.GetMethodHash(legacyMethod));
            dims.EnsureQueryTable(legacyTables);
            dims.EnsureMessage(legacyMessage);
        });
        var stored = await Stored(legacy);
        Check(stored is not null && stored.Length == 4000 && legacy.StartsWith(stored, StringComparison.Ordinal),
            "legacy column stores first 4000 chars");
        Check((await Stored(legacyMixed)) == legacyMixed[..4000],
            "legacy column stores the original-case prefix, not upper-cased");
        Check((await StoredMethod(legacyMethod)) == legacyMethod[..500],
            "legacy MethodNames.Name stores first 500 chars");
        Check((await StoredTables(legacyTables)) == legacyTables[..1000],
            "legacy QueryTables.TableNames stores first 1000 chars");
        Check((await StoredMessage(legacyMessage)) == legacyMessage[..4000],
            "legacy Messages.MessageText stores first 4000 chars");

        await using (var c = await Open())
        {
            var importer = Importer();
            var directMethod = "DirectLegacyMethod." + new string('D', 700);
            importer.EnsureMethodName(c, directMethod, MethodHash(directMethod));
            Check((await StoredMethod(directMethod)) == directMethod[..500],
                "direct EnsureMethodName keeps the legacy 500-char limit");
            var directTables = new string('U', 1500);
            importer.EnsureQueryTable(c, directTables);
            Check((await StoredTables(directTables)) == directTables[..1000],
                "direct EnsureQueryTable keeps the legacy 1000-char limit");
            var directMessage = new string('V', 5000);
            importer.EnsureMessage(c, directMessage);
            Check((await StoredMessage(directMessage)) == directMessage[..4000],
                "direct EnsureMessage keeps the legacy 4000-char limit");
        }

        var script = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "full-sql-text.sql"));
        await using (var c = await Open()) { await Exec(c, script); await Exec(c, script); }
        await using (var c = await Open())
        {
            foreach (var (table, column, _) in Columns)
            {
                Check(await MaxLength(c, table, column) == -1,
                    $"upgrade script widens {table}.{column} to nvarchar(max)");
                Check(Importer().ColumnSupportsFullText(c, table, column),
                    $"new importer detects full-text {table}.{column}");
            }
            Check(Importer().QueryStatementsSupportFullText(c), "new importer detects full-text column");
        }
        foreach (var (table, column, _) in Columns)
            Check(await Nullable(table, column) == nullable[table + "." + column],
                $"upgrade preserves {table}.{column} nullability");
        Check((await Stored(legacy))?.Length == 4000, "existing truncated row is not rewritten");
        Check((await StoredMethod(legacyMethod))?.Length == 500, "existing truncated method name is not rewritten");
        Check((await StoredTables(legacyTables))?.Length == 1000, "existing truncated table names are not rewritten");
        Check((await StoredMessage(legacyMessage))?.Length == 4000, "existing truncated message is not rewritten");

        // Re-importing the same values repairs the truncated rows in place: the hash
        // is computed on the full text, so the stored prefix is the same value.
        await Import("repair", [legacy, legacyMixed], dims =>
        {
            dims.EnsureMethodName(legacyMethod, dims.GetMethodHash(legacyMethod));
            dims.EnsureQueryTable(legacyTables);
            dims.EnsureMessage(legacyMessage);
        });
        Check(await Stored(legacy) == legacy, "re-import repairs the truncated statement");
        Check(await Stored(legacyMixed) == legacyMixed, "re-import repairs the truncated statement with its original casing");
        Check(await StoredMethod(legacyMethod) == legacyMethod, "re-import repairs the truncated method name");
        Check(await StoredTables(legacyTables) == legacyTables, "re-import repairs the truncated table names");
        Check(await StoredMessage(legacyMessage) == legacyMessage, "re-import repairs the truncated message");

        var lengths = new[] { 3999, 4000, 4001, 8000 };
        var viaDims = lengths.Select(n => Statement('B', n)).Append(UnicodeStatement(4500)).ToArray();
        await Import("dims", viaDims);
        foreach (var s in viaDims)
            Check(await Stored(s) == s, $"dimension path stores {s.Length} chars in full");

        var prefix = Statement('C', 4000);
        var tailA = prefix + " ORDER BY COLUMN_A";
        var tailB = prefix + " ORDER BY COLUMN_B";
        await Import("tails", [tailA, tailB]);
        Check(await Stored(tailA) == tailA && await Stored(tailB) == tailB,
            "statements sharing a 4000-char prefix keep distinct tails");

        // Original casing is preserved; the hash still uses the upper-cased form, so
        // the same statement in a different case maps to the same row.
        var mixed = MixedStatement('X', 4500);
        await Import("casing", [mixed]);
        Check(await Stored(mixed) == mixed, "dimension path preserves the original casing");
        Check(await Stored(mixed.ToUpperInvariant()) == mixed,
            "upper-cased form of the same statement resolves to the same row");

        // The other columns store full text past their old limits too.
        var longMethod = "BoundaryMethod." + new string('B', 501);
        var longTables = new string('Q', 1001);
        var longMessage = new string('H', 4001);
        await Import("boundaries", [], dims =>
        {
            dims.EnsureMethodName(longMethod, dims.GetMethodHash(longMethod));
            dims.EnsureQueryTable(longTables);
            dims.EnsureMessage(longMessage);
        });
        Check(await StoredMethod(longMethod) == longMethod, "dimension path stores a method name past 500 chars in full");
        Check(await StoredTables(longTables) == longTables, "dimension path stores table names past 1000 chars in full");
        Check(await StoredMessage(longMessage) == longMessage, "dimension path stores a message past 4000 chars in full");

        await using (var c = await Open())
        {
            var direct = MixedStatement('D', 6000);
            var importer = Importer();
            var hash = importer.EnsureQueryStatement(c, direct);
            Check(hash == SqlImporter.ComputeHash(direct.ToUpperInvariant()) && await Stored(direct) == direct,
                "direct EnsureQueryStatement stores full text with its original casing");

            var directMethod = "DirectMethod." + new string('E', 700);
            importer.EnsureMethodName(c, directMethod, MethodHash(directMethod));
            Check(await StoredMethod(directMethod) == directMethod,
                "direct EnsureMethodName stores full text");
            var directTables = new string('R', 1500);
            importer.EnsureQueryTable(c, directTables);
            Check(await StoredTables(directTables) == directTables,
                "direct EnsureQueryTable stores full text");
            var directMessage = new string('S', 5000);
            importer.EnsureMessage(c, directMessage);
            Check(await StoredMessage(directMessage) == directMessage,
                "direct EnsureMessage stores full text");
        }
        return checks;
    }

    static string Statement(char tag, int length)
    {
        var head = $"SELECT T{tag}.RECID FROM TABLE{tag} T{tag} WHERE ";
        var sb = new StringBuilder(head, length);
        var i = 0;
        while (sb.Length < length) sb.Append($"T{tag}.F{i++ % 10}=1 AND ");
        return sb.ToString(0, length);
    }

    static string MixedStatement(char tag, int length)
    {
        var head = $"Select RecId, Name From CustTable{tag} Where ";
        var sb = new StringBuilder(head, length);
        var i = 0;
        while (sb.Length < length) sb.Append($"CustTable{tag}.Field{i++ % 10} = 1 And ");
        return sb.ToString(0, length);
    }

    static string UnicodeStatement(int length)
    {
        var sb = new StringBuilder("SELECT NAME FROM CUSTTABLE WHERE NAME = N'", length);
        while (sb.Length < length) sb.Append("ÇĞİÖŞÜ漢字");
        return sb.ToString(0, length);
    }

    static async Task Import(string label, string[] statements, Action<InMemoryDimensions>? extra = null)
    {
        var id = await Register();
        await using var c = await Open();
        var importer = Importer();
        var trace = (await importer.BeginImportAsync(c, "account", "etl-uploads", Name(id), $"\"sqltext-{label}\"", default)).TraceId;
        await importer.SetContentHashAsync(c, Hash("sqltext-" + label + Guid.NewGuid()));
        importer.FlushStageBatch(c, [Row(1, 64), Row(2, 8)], []);
        var dims = Dimensions(trace);
        foreach (var s in statements) dims.EnsureQueryStatement(s);
        extra?.Invoke(dims);
        importer.FinishDimensions(c, trace, dims, new() { Staged = 2 });
        await importer.PromoteStageToTraceLines(c);
        await importer.CompleteImportAsync(c);
        await importer.CleanupCompletedAsync(c);
    }

    static async Task<string?> Stored(string statement) =>
        await StoredText("QueryStatements", "QueryStatementHash", "Statement",
            SqlImporter.ComputeHash(statement.ToUpperInvariant()));

    static async Task<string?> StoredMethod(string name) =>
        await StoredText("MethodNames", "MethodHash", "Name", MethodHash(name));

    static async Task<string?> StoredTables(string tables) =>
        await StoredText("QueryTables", "QueryTableHash", "TableNames", SqlImporter.ComputeHash(tables));

    static async Task<string?> StoredMessage(string text) =>
        await StoredText("Messages", "MessageHash", "MessageText", SqlImporter.ComputeHash(text));

    static long MethodHash(string name) => new InMemoryDimensions().GetMethodHash(name);

    static async Task<string?> StoredText(string table, string hashColumn, string textColumn, long hash)
    {
        await using var c = await Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = $"SELECT {textColumn} FROM dbo.{table} WHERE {hashColumn}=@h";
        cmd.Parameters.Add("@h", SqlDbType.BigInt).Value = hash;
        return await cmd.ExecuteScalarAsync() as string;
    }

    static async Task<long> MaxLength(SqlConnection c, string table, string column)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT COL_LENGTH(@t,@c)";
        cmd.Parameters.Add("@t", SqlDbType.NVarChar, 256).Value = "dbo." + table;
        cmd.Parameters.Add("@c", SqlDbType.NVarChar, 128).Value = column;
        return Convert.ToInt64(await cmd.ExecuteScalarAsync());
    }

    static async Task<bool> Nullable(string table, string column)
    {
        await using var c = await Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT is_nullable FROM sys.columns WHERE object_id=OBJECT_ID(@t) AND name=@c";
        cmd.Parameters.Add("@t", SqlDbType.NVarChar, 256).Value = "dbo." + table;
        cmd.Parameters.Add("@c", SqlDbType.NVarChar, 128).Value = column;
        return Convert.ToBoolean(await cmd.ExecuteScalarAsync());
    }

    static SqlImporter Importer() => new(NullLogger<SqlImporter>.Instance);
    static byte[] Hash(string text) => SHA256.HashData(Encoding.UTF8.GetBytes(text));
    static string Name(Guid id) => $"_imports/{id:D}/sample.etl";
    static StageRow Row(int seq, int type) => new()
    {
        ThreadId = -1, Seq = seq, SeqEnd = seq, CallTypeId = type, TS = 1, TSEnd = 2, IsComplete = true,
        MethodHash = type == 8 ? SqlImporter.ComputeHash("test.method") : null, IncNano = 1000000, ExcNano = 1000000
    };
    static InMemoryDimensions Dimensions(int trace)
    {
        var dims = new InMemoryDimensions();
        var user = dims.GetUserId("synthetic-user");
        var cust = dims.GetCustomerId("synthetic-customer");
        var sess = dims.GetUserSessionId(trace, "session", user, cust);
        dims.GetThreadId("00000000-0000-0000-0000-000000000001", "", sess, trace);
        dims.EnsureMethodName("test.method", dims.GetMethodHash("test.method"));
        return dims;
    }
    static async Task<Guid> Register()
    {
        var id = Guid.NewGuid();
        await using var conn = await Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "EXEC dbo.tp_RegisterUpload @id,N'account',N'etl-uploads',@name,N'synthetic-session'";
        cmd.Parameters.Add("@id", SqlDbType.UniqueIdentifier).Value = id;
        cmd.Parameters.Add("@name", SqlDbType.NVarChar, 1024).Value = Name(id);
        await cmd.ExecuteNonQueryAsync();
        return id;
    }
    static async Task<SqlConnection> Open()
    {
        var conn = new SqlConnection(databaseString);
        await conn.OpenAsync();
        return conn;
    }
    static async Task Exec(SqlConnection conn, string sql)
    {
        using var cmd = conn.CreateCommand(); cmd.CommandText = sql; cmd.CommandTimeout = 120;
        await cmd.ExecuteNonQueryAsync();
    }
    static void Check(bool result, string label)
    {
        if (!result) throw new InvalidOperationException("FAIL sql text: " + label);
        checks++;
        Console.WriteLine("PASS sql text: " + label);
    }
}
