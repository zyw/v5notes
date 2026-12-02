package xin.v5ai.vault.util;

import javax.naming.NamingEnumeration;
import javax.naming.directory.Attribute;
import javax.naming.directory.Attributes;
import javax.naming.directory.DirContext;
import javax.naming.directory.InitialDirContext;
import java.util.Hashtable;

/**
 * Verifies DNS TXT ownership for a site's custom domain.
 */
@FunctionalInterface
public interface VaultDomainDnsVerifier {

    boolean verifyTxt(String domain, String expectedToken);

    static VaultDomainDnsVerifier jndiDefault() {
        return (domain, expectedToken) -> {
            if (domain == null || domain.isBlank() || expectedToken == null || expectedToken.isBlank()) {
                return false;
            }
            return hasTxtRecord("_v5notes." + domain, expectedToken) || hasTxtRecord(domain, expectedToken);
        };
    }

    private static boolean hasTxtRecord(String host, String expectedToken) {
        try {
            Hashtable<String, String> env = new Hashtable<>();
            env.put("java.naming.factory.initial", "com.sun.jndi.dns.DnsContextFactory");
            env.put("com.sun.jndi.dns.timeout.initial", "2500");
            env.put("com.sun.jndi.dns.timeout.retries", "1");
            DirContext ctx = new InitialDirContext(env);
            try {
                Attributes attrs = ctx.getAttributes(host, new String[]{"TXT"});
                Attribute txt = attrs.get("TXT");
                if (txt == null) return false;
                NamingEnumeration<?> all = txt.getAll();
                while (all.hasMore()) {
                    String val = String.valueOf(all.next());
                    if (val.contains(expectedToken)) return true;
                }
                return false;
            } finally {
                ctx.close();
            }
        } catch (Exception ex) {
            return false;
        }
    }
}
