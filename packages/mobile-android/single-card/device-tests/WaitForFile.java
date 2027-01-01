package io.github.rph.androidsinglecard.tests;

import com.android.uiautomator.core.UiObject;
import com.android.uiautomator.core.UiSelector;
import com.android.uiautomator.testrunner.UiAutomatorTestCase;
import java.util.regex.Pattern;

/** 用系统 UiAutomator 等待实际文件节点，不以固定延时猜测 ColorOS 加载完成。 */
public final class WaitForFile extends UiAutomatorTestCase {
    public void testFileAppears() throws Exception {
        String filename = getParams().getString("filename");
        StringBuilder pattern = new StringBuilder("(?s)");
        for (int index = 0; index < filename.length(); index++) {
            pattern.append(Pattern.quote(filename.substring(index, index + 1))).append("\\s*");
        }
        UiObject file = new UiObject(new UiSelector().textMatches(pattern.toString()));
        assertTrue("系统选择器 60 秒内未显示原文件 " + filename, file.waitForExists(60000));
        System.out.println("FILE_NODE_READY filename=" + filename);
    }
}
