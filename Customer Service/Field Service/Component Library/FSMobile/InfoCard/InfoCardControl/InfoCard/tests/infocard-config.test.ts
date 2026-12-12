/** @jest-environment node */
import { execFileSync, execSync } from "child_process";
import { existsSync } from "fs";
import { pacFetch, resolvePacExecutable } from "../../../tools/infocard-config";

jest.mock("child_process", () => ({
    execFileSync: jest.fn(),
    execSync: jest.fn(),
}));
jest.mock("fs", () => ({
    ...jest.requireActual("fs"),
    existsSync: jest.fn(),
}));

describe("PAC FetchXML invocation", () => {
    const originalPath = process.env.PATH;
    beforeEach(() => {
        jest.clearAllMocks();
        process.env.PATH = "C:\\PAC";
        jest.mocked(existsSync).mockImplementation((file) => file === "C:\\PAC\\pac.launcher.exe");
    });
    afterEach(() => {
        if (originalPath === undefined) delete process.env.PATH;
        else process.env.PATH = originalPath;
    });

    it("resolves the native Windows launcher behind pac.cmd without invoking a shell", () => {
        expect(resolvePacExecutable("win32", '"C:\\PAC";C:\\other')).toBe("C:\\PAC\\pac.launcher.exe");
        expect(resolvePacExecutable("linux", "")).toBe("pac");
        jest.mocked(existsSync).mockReturnValue(false);
        expect(() => resolvePacExecutable("win32", "C:\\missing")).toThrow("PAC CLI native executable not found");
    });

    it("passes quotes, backslashes and shell metacharacters as one literal argument", () => {
        const xml = `<fetch><entity name="systemform"><filter><condition value='C:\\forms\\" & $(echo unsafe) \`echo unsafe\` %PATH%'/></filter></entity></fetch>`;
        jest.mocked(execFileSync).mockReturnValue("<form />");

        expect(pacFetch(xml)).toBe("<form />");
        expect(execFileSync).toHaveBeenCalledWith(
            process.platform === "win32" ? "C:\\PAC\\pac.launcher.exe" : "pac",
            ["org", "fetch", "--xml", xml],
            { encoding: "utf-8", timeout: 30000 },
        );
        expect(execSync).not.toHaveBeenCalled();
    });

    it("propagates PAC failures", () => {
        jest.mocked(execFileSync).mockImplementation(() => { throw new Error("PAC failed"); });
        expect(() => pacFetch("<fetch />")).toThrow("PAC failed");
    });
});
