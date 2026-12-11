import "dotenv/config";

const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL must point to a dedicated test database");

const testDatabase = new URL(testUrl);
const developmentUrl = process.env.DATABASE_URL;
if (developmentUrl) {
  const developmentDatabase = new URL(developmentUrl);
  if (testDatabase.pathname === developmentDatabase.pathname) {
    throw new Error("TEST_DATABASE_URL must use a different database name from DATABASE_URL");
  }
}
process.env.DATABASE_URL = testUrl;
