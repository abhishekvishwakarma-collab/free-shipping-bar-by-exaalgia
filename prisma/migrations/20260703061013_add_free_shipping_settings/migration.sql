-- CreateTable
CREATE TABLE "FreeShippingSettings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "enableCartPage" BOOLEAN NOT NULL DEFAULT true,
    "enableCartDrawer" BOOLEAN NOT NULL DEFAULT true,
    "enableTopBar" BOOLEAN NOT NULL DEFAULT false,
    "enableProductPage" BOOLEAN NOT NULL DEFAULT false,
    "cartPagePosition" TEXT NOT NULL DEFAULT 'above_checkout',
    "goalAmount" REAL NOT NULL DEFAULT 50,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "progressMessage" TEXT NOT NULL DEFAULT 'Spend {remaining_amount} more to unlock free shipping',
    "unlockedMessage" TEXT NOT NULL DEFAULT 'Free shipping unlocked!',
    "backgroundColor" TEXT NOT NULL DEFAULT '#FFFFFF',
    "accentColor" TEXT NOT NULL DEFAULT '#6D28D9',
    "textColor" TEXT NOT NULL DEFAULT '#111827',
    "fontSize" TEXT NOT NULL DEFAULT '14px',
    "fontFamily" TEXT NOT NULL DEFAULT 'Inter',
    "borderRadius" TEXT NOT NULL DEFAULT '16px',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "FreeShippingSettings_shop_key" ON "FreeShippingSettings"("shop");
