import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft, KeyRound } from 'lucide-react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

// Passwords are reset by an admin, never by email. See docs/password-resets.md.
export default async function ForgotPasswordPage() {
  const t = await getTranslations('ForgotPasswordPage');
  return (
    <div className="bg-background flex min-h-screen items-center justify-center px-4">
      <Card className="border-border bg-card w-full max-w-md">
        <CardHeader className="items-center text-center">
          <div className="bg-primary/10 mb-2 flex h-12 w-12 items-center justify-center rounded-xl">
            <KeyRound className="text-primary h-6 w-6" />
          </div>
          <CardTitle className="text-foreground text-xl">
            {t('askAdminTitle')}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('askAdminDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center">
          <Link
            href="/login"
            className="text-primary hover:text-primary/80 inline-flex items-center gap-2 text-sm"
          >
            <ArrowLeft className="h-4 w-4" />
            {t('backToSignIn')}
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
